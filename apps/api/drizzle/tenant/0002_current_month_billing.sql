-- data: monthly plans are billed up to the current month only; each later month is added when it starts
-- (ensureMonthlyCharges). Monthly charges for months after the current Cairo month are cancelled, and what was paid on
-- them goes back to the paying payments as credit (رصيد) — exactly what cancelCharges() does: the allocations are
-- deleted, payments.unallocated_amount grows by the same amount, paid_amount → 0. Credit is not re-applied here: it
-- pays each next month when ensureMonthlyCharges bills it (and reopens these rows, recognised by their note).
-- Course 'installment' rows are another kind and are not touched. Idempotent: a second run finds nothing to cancel.
-- First the students are locked (in id order, like every money movement), so a payment the running API is recording
-- finishes before this, and the cancellation below sees it.
DO $$
BEGIN
	PERFORM 1 FROM students s
	WHERE s.id IN (
		SELECT i.student_id FROM installments i
		WHERE i.kind = 'monthly' AND i.state IN ('open', 'paid')
			AND i.period_month > date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date)
	ORDER BY s.id
	FOR UPDATE;
END $$;
--> statement-breakpoint
WITH doomed AS (
	SELECT i.id FROM installments i
	WHERE i.kind = 'monthly' AND i.state IN ('open', 'paid')
		AND i.period_month > date_trunc('month', now() AT TIME ZONE 'Africa/Cairo')::date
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
