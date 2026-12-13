BEGIN;
SET LOCAL lock_timeout='5s';

-- Do not permanently block uninstalling an AI model because of already-failed
-- jobs or stale/abandoned provider executions. Active defaults, in-flight
-- pending/processing jobs, pending usage outbox entries, active auxiliary
-- requests, and recent in-flight executions remain protected, and historical
-- usage/job/execution records are preserved.
CREATE OR REPLACE FUNCTION public.ai_model_uninstall_reasons(_model public.ai_models)
 RETURNS text[]
 LANGUAGE plpgsql
 VOLATILE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE reasons text[]:='{}'; k text;
BEGIN
 FOR k IN SELECT key FROM public.app_settings WHERE key IN ('ai_generator_default_model','ai_quality_check_default_model','ai_tools_default_model')
  AND (value->>'model'=_model.provider_model_id OR value->>'registryId'=_model.id::text) LOOP
  reasons:=array_append(reasons,'default:'||k);
 END LOOP;

 IF EXISTS(SELECT 1 FROM public.ai_generation_jobs WHERE status IN ('pending','processing') AND coalesce(model,input_payload->>'generationModel',input_payload->>'model')=_model.provider_model_id)
  OR EXISTS(SELECT 1 FROM public.ai_quality_check_actions WHERE status IN ('pending','processing') AND coalesce(model,input_payload->>'qualityCheckModel',input_payload->>'model')=_model.provider_model_id) THEN
  reasons:=array_append(reasons,'active_jobs');
 END IF;

 IF EXISTS(
  SELECT 1
  FROM public.ai_provider_executions e
  LEFT JOIN public.ai_generation_jobs j ON j.id=e.job_id AND j.user_id=e.user_id
  LEFT JOIN public.ai_quality_check_actions q ON q.id=e.quality_action_id AND q.user_id=e.user_id
  WHERE e.model=_model.provider_model_id
   AND (
    (e.state IN ('execution_unknown','accepted')
     AND (
      j.status IN ('pending','processing')
      OR q.status IN ('pending','processing')
      OR (e.job_id IS NULL AND e.quality_action_id IS NULL AND e.created_at > now() - interval '15 minutes')
     ))
    OR (e.result IS NOT NULL AND e.application_resolution IS NULL AND (
      (j.status='processing' AND j.cancel_requested_at IS NULL)
      OR (q.status='processing' AND q.cancel_requested_at IS NULL)
    ))
   )
 ) THEN
  reasons:=array_append(reasons,'unresolved_execution');
 END IF;

 IF EXISTS(
  SELECT 1
  FROM public.ai_provider_executions e
  LEFT JOIN public.ai_generation_jobs j ON j.id=e.job_id AND j.user_id=e.user_id
  LEFT JOIN public.ai_quality_check_actions q ON q.id=e.quality_action_id AND q.user_id=e.user_id
  WHERE e.model=_model.provider_model_id
   AND e.state<>'not_dispatched'
   AND public.ai_execution_usage_is_final(e) IS DISTINCT FROM true
   AND (
    j.status IN ('pending','processing')
    OR q.status IN ('pending','processing')
    OR (e.job_id IS NULL AND e.quality_action_id IS NULL AND e.created_at > now() - interval '15 minutes')
   )
 ) THEN
  reasons:=array_append(reasons,'accounting_pending');
 END IF;

 IF EXISTS(
  SELECT 1
  FROM public.ai_provider_executions e
  JOIN public.ai_generation_jobs j ON j.id=e.job_id AND j.user_id=e.user_id
  WHERE e.model=_model.provider_model_id
   AND e.result IS NOT NULL
   AND e.application_resolution IS NULL
   AND j.status='processing'
   AND j.cancel_requested_at IS NULL
 ) THEN
  reasons:=array_append(reasons,'recovery_pending');
 END IF;

 IF EXISTS(SELECT 1 FROM public.ai_usage_outbox WHERE payload->>'model'=_model.provider_model_id) THEN
  reasons:=array_append(reasons,'usage_pending');
 END IF;

 IF EXISTS(
  SELECT 1
  FROM public.ai_auxiliary_model_uses u
  JOIN public.ai_auxiliary_requests r ON r.id=u.request_id
  WHERE u.model=_model.provider_model_id
   AND (
    r.status IN ('pending','processing')
    OR u.receipt_id IS NULL
    OR NOT EXISTS(SELECT 1 FROM public.ai_usage_logs l WHERE l.id=u.receipt_id AND l.user_id=u.user_id AND l.model=u.model AND l.provider_usage_state='final')
   )
 ) THEN
  reasons:=array_append(reasons,'active_auxiliary');
 END IF;

 IF NOT public.ai_legacy_fallback_safe(ARRAY[_model.provider_model_id]) THEN
  reasons:=array_append(reasons,'legacy_fallback');
 END IF;

 IF EXISTS(SELECT 1 FROM pg_constraint WHERE contype='f' AND confrelid='public.ai_models'::regclass) THEN
  reasons:=array_append(reasons,'foreign_key');
 END IF;

 RETURN reasons;
END $function$;

COMMIT;
