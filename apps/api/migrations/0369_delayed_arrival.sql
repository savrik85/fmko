-- Závazný nákup s pozdějším příchodem hráče (2026-12-29).
--
-- Kupec zaplatí hned, hráč ale do domluveného dne zůstane u prodávajícího.
-- `arrival`: NULL = hned, 'season' = po sezóně, jinak den YYYY-MM-DD (herní kalendář).
-- Dohodnutý příchod drží záznam v `loan_agreements` s deal_kind = 'delayed_transfer'
-- (transfers/delayed-arrival.ts): lender = kupec, borrower = prodávající, until = den příchodu.
-- Jen přidávací změny.

ALTER TABLE transfer_offers ADD COLUMN arrival TEXT;
ALTER TABLE transfer_offer_events ADD COLUMN arrival TEXT;

-- 'loan' | 'delayed_transfer'
ALTER TABLE loan_agreements ADD COLUMN deal_kind TEXT NOT NULL DEFAULT 'loan';
-- 1 = příchod po sezóně, den se srovnává s koncem sezóny prodávajícího
ALTER TABLE loan_agreements ADD COLUMN arrives_after_season INTEGER NOT NULL DEFAULT 0;
-- Co se při přijetí odvedlo soutěži (kupec meziligový poplatek, prodávající odvod). Když obchod
-- padne, protože hráč mezitím skončil, vrací se to i s cenou.
ALTER TABLE loan_agreements ADD COLUMN buyer_fee INTEGER NOT NULL DEFAULT 0;
ALTER TABLE loan_agreements ADD COLUMN seller_levy INTEGER NOT NULL DEFAULT 0;
