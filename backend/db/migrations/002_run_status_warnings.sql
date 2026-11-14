-- 002: a run can finish with warnings (for example a missing optional input).
-- Previously 'success' hid these. Forward-only change to the status check.

ALTER TABLE pipeline_runs DROP CONSTRAINT IF EXISTS pipeline_runs_status_check;
ALTER TABLE pipeline_runs ADD CONSTRAINT pipeline_runs_status_check
    CHECK (status IN ('running', 'success', 'success_with_warnings', 'partial', 'failed'));
