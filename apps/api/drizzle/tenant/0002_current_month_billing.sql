-- data: monthly plans are billed up to the current month only; each later month is added when it starts
-- (ensureMonthlyCharges). For ACTIVE monthly plans:
-- 1. A plan without an end gets the end of the run the previous version billed up front (the last day of its last
--    generated month), as new plans do (monthlyRunEnd): a later academic year or a longer group never bills months
--    the plan did not cover.
-- 2. Monthly charges for months after the current Cairo month are cancelled, and what was paid on them goes back to
--    the paying payments as credit (رصيد) — exactly what cancelCharges() does: the allocations are deleted,
--    payments.unallocated_amount grows by the same amount, paid_amount → 0. Credit is not re-applied here: it pays
--    each next month when ensureMonthlyCharges bills it (and reopens these rows, recognised by their note).
-- A closed plan's later months were kept on purpose (closed from a later date) and stay. Course 'installment' rows
-- are another kind and are not touched. Idempotent: a second run finds nothing to change.
-- First the students are locked (in id order, like every money movement), so a payment the running API is recording
-- finishes before this, and the cancellation below sees it.
DO $$
BEGIN
	PERFORM 1 FROM students s
	WHERE s.id IN (
		SELECT i.student_id FROM installments i JOIN student_plans sp ON sp.id = i.student_plan_id AND sp.state = 'active'
		WHERE i.kind = 'monthly' AND i.state IN ('open', 'paid')
			AND i.period_month > date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date)
	ORDER BY s.id
	FOR UPDATE;
END $$;
--> statement-breakpoint
UPDATE student_plans sp SET end_date = (r.last_month + interval '1 month' - interval '1 day')::date
FROM (SELECT i.student_plan_id, max(i.period_month) AS last_month FROM installments i WHERE i.kind = 'monthly' GROUP BY i.student_plan_id) r
WHERE sp.id = r.student_plan_id AND sp.state = 'active' AND sp.type = 'monthly' AND sp.end_date IS NULL;
--> statement-breakpoint
WITH doomed AS (
	SELECT i.id FROM installments i
	WHERE i.kind = 'monthly' AND i.state IN ('open', 'paid')
		AND i.period_month > date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date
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
