-- data, forward-fix only (no down migration: a correction ships as a new migration). Monthly plans are billed up to
-- the current month only; each later month is added when it starts (ensureMonthlyCharges). One statement:
-- 1. Lock, in id order (like every money movement), the students of the two updates below: a payment or a
--    withdrawal the running API is recording finishes first, and both updates are restricted to these students.
-- 2. Every monthly plan (any state: a paused plan may be resumed) ends where the run the previous version billed
--    ended: end_date = least(its own end, the last day of its last generated month — rows in any state). A plan with
--    no monthly row (every month it covered was billed by another plan, e.g. a mid-month plan change) ends with its
--    start month, which stays billed by that other plan. So this version never bills a month the previous one did
--    not, whatever the academic year, group or enrollment ends say now. (billing/plans.ts LEGACY_RUN_END)
-- 3. For ACTIVE plans, monthly charges for months after the current Cairo month are cancelled, and what was paid on
--    them goes back to the paying payments as credit (رصيد) — exactly what cancelCharges() does: the allocations
--    are deleted, payments.unallocated_amount grows by the same amount, paid_amount → 0. Credit is not re-applied
--    here: the daily job spends it (spendReleasedCredit, ensureMonthlyCharges), and each row is reopened, recognised
--    by its note, when its month starts. A closed plan's later months were kept on purpose (closed from a later
--    date) and stay. Course 'installment' rows are another kind and are not touched.
-- Idempotent: a second run finds nothing to change.
DO $$
DECLARE
	next_month CONSTANT date := (date_trunc('month', now() AT TIME ZONE 'Africa/Cairo') + interval '1 month')::date;
	locked int[];
BEGIN
	SELECT coalesce(array_agg(x.id ORDER BY x.id), '{}') INTO locked FROM (
		SELECT s.id FROM students s
		WHERE s.id IN (
			SELECT sp.student_id FROM student_plans sp
			WHERE sp.type = 'monthly' AND sp.end_date IS DISTINCT FROM least(
				CASE WHEN sp.end_date >= sp.start_date THEN sp.end_date END,
				(coalesce((SELECT max(l.period_month) FROM installments l WHERE l.student_plan_id = sp.id AND l.kind = 'monthly'),
					date_trunc('month', sp.start_date::timestamp)::date) + interval '1 month' - interval '1 day')::date)
			UNION
			SELECT i.student_id FROM installments i JOIN student_plans sp ON sp.id = i.student_plan_id AND sp.state = 'active'
			WHERE i.kind = 'monthly' AND i.state IN ('open', 'paid') AND i.period_month >= next_month)
		ORDER BY s.id
		FOR UPDATE) x;

	UPDATE student_plans sp SET end_date = r.run_end
	FROM (
		SELECT p.id, least(
			CASE WHEN p.end_date >= p.start_date THEN p.end_date END,
			(coalesce((SELECT max(l.period_month) FROM installments l WHERE l.student_plan_id = p.id AND l.kind = 'monthly'),
				date_trunc('month', p.start_date::timestamp)::date) + interval '1 month' - interval '1 day')::date) AS run_end
		FROM student_plans p
		WHERE p.type = 'monthly' AND p.student_id = ANY(locked)
	) r
	WHERE sp.id = r.id AND sp.end_date IS DISTINCT FROM r.run_end;

	WITH doomed AS (
		SELECT i.id FROM installments i
		WHERE i.kind = 'monthly' AND i.state IN ('open', 'paid') AND i.period_month >= next_month
			AND i.student_id = ANY(locked)
			AND i.student_plan_id IN (SELECT sp.id FROM student_plans sp WHERE sp.state = 'active')
		FOR UPDATE
	), released AS (
		DELETE FROM payment_allocations pa USING doomed d WHERE pa.installment_id = d.id
		RETURNING pa.payment_id, pa.amount
	), credited AS (
		UPDATE payments p SET unallocated_amount = p.unallocated_amount + s.amount, updated_at = now()
		FROM (SELECT payment_id, sum(amount) AS amount FROM released GROUP BY payment_id) s
		WHERE p.id = s.payment_id AND p.state = 'posted'
		RETURNING p.id
	)
	UPDATE installments i SET paid_amount = 0, state = 'cancelled', note = 'اتلغى: الشهور بتتحسب لحد الشهر الحالي'
	FROM doomed d
	WHERE i.id = d.id;
END $$;
