BEGIN;
SET LOCAL lock_timeout='5s';

-- Do not permanently block uninstalling an AI model because of old failed,
-- cancelled, or abandoned Music Inspiration jobs. Active queued/running jobs
-- and recent (<15 min) unsettled jobs remain protected.
CREATE OR REPLACE FUNCTION public.guard_music_inspiration_model_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF EXISTS(
  SELECT 1
  FROM public.music_inspiration_jobs j
  WHERE j.model=OLD.provider_model_id
   AND (
    j.status IN ('queued','running')
    OR (
     j.created_at > now() - interval '15 minutes'
     AND (
      j.status='unknown'
      OR EXISTS(
       SELECT 1
       FROM public.music_inspiration_dispatches d
       WHERE d.job_id=j.id
        AND d.kind='ai'
        AND (
         d.state<>'observed'
         OR NOT EXISTS(
          SELECT 1
          FROM public.ai_usage_logs l
          WHERE l.id=j.execution_id
           AND l.user_id=j.user_id
           AND l.model=j.model
           AND l.provider_usage_state='final'
         )
        )
      )
     )
    )
   )
 ) THEN
  RAISE EXCEPTION 'Model has active music inspiration or unsettled usage';
 END IF;
 RETURN OLD;
END $function$;

CREATE OR REPLACE FUNCTION public.guard_music_inspiration_planner_delete()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
 IF EXISTS(
  SELECT 1
  FROM public.music_inspiration_jobs j
  WHERE j.planner_model=OLD.provider_model_id
   AND j.planner_provider=OLD.provider::text
   AND (
    j.status IN ('queued','running')
    OR (
     j.created_at > now() - interval '15 minutes'
     AND (
      j.status='unknown'
      OR EXISTS(
       SELECT 1
       FROM public.music_inspiration_dispatches d
       WHERE d.job_id=j.id
        AND d.kind='planner'
        AND d.state<>'observed'
      )
     )
    )
   )
 ) THEN
  RAISE EXCEPTION 'Planner has active or unreconciled research' USING ERRCODE='23503';
 END IF;
 RETURN OLD;
END $function$;

COMMIT;
