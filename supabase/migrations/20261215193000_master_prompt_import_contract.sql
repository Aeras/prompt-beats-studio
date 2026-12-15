CREATE OR REPLACE FUNCTION public.generator_prompt_import(_label text,_content text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_id uuid; v_hash text; keys_found text[]; m text[]; example jsonb; valid_output boolean:=false;
 member_pattern constant text := '"(?:title|lyrics|tags|note)"\s*:\s*"(?:[^"\\]|\\.)+"';
BEGIN
 PERFORM public.assert_prompt_registry_admin();
 PERFORM pg_advisory_xact_lock(743019,1);
 IF length(btrim(_label)) NOT BETWEEN 3 AND 160 OR octet_length(_content) NOT BETWEEN 100 AND 131072
 OR _content ~ '[\x01-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F]' THEN RAISE EXCEPTION 'invalid template'; END IF;
 SELECT array_agg(DISTINCT hit[1]) INTO keys_found
 FROM regexp_matches(_content,'\{\{([^{}]*)\}\}','g') AS hit;
 IF strpos(regexp_replace(_content,'\{\{[^{}]*\}\}',' ','g'), '{{') > 0
   OR cardinality(keys_found) IS DISTINCT FROM 9 OR NOT keys_found @>
   ARRAY['CORE_IDEA','GENRES','MOOD','LANGUAGE','TARGET_PLATFORM','SONG_STRUCTURE','PRODUCTION_STYLE','ADDITIONAL_INSTRUCTIONS','SONG_BLUEPRINT']
 THEN RAISE EXCEPTION 'invalid placeholders'; END IF;
 -- Count literal members before jsonb collapses duplicates, then require four distinct keys.
 FOR m IN SELECT regexp_matches(_content,
   '\{\s*(?:'||member_pattern||'\s*,\s*){3}'||member_pattern||'\s*\}', 'g') LOOP
  BEGIN
   example:=m[1]::jsonb;
   IF (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(example) key)=ARRAY['lyrics','note','tags','title']
    AND NOT EXISTS(SELECT 1 FROM jsonb_each(example) WHERE jsonb_typeof(value)<>'string' OR length(value#>>'{}')=0) THEN valid_output:=true; END IF;
  EXCEPTION WHEN invalid_text_representation THEN NULL;
  END;
 END LOOP;
 IF NOT valid_output THEN RAISE EXCEPTION 'invalid output contract'; END IF;
 v_hash:=encode(extensions.digest(_content,'sha256'),'hex');
 INSERT INTO public.generator_prompt_versions(label,family,content,digest,created_by) VALUES(btrim(_label),'master_v1',_content,v_hash,auth.uid()) RETURNING id INTO v_id;
 INSERT INTO public.generator_prompt_audit(actor,action,prompt_id,digest) VALUES(auth.uid(),'import',v_id,v_hash);
 RETURN v_id;
END $$;
