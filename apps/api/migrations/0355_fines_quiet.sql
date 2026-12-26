-- 0355: Hráč na pokutu píše, jen když se ohradí, odmítne platit nebo ji dostal v SMS.
-- Jak pokutu vzal, je vidět na stránce Pokuty: accepts | grumbles | objects | refuses.
ALTER TABLE fines ADD COLUMN stance TEXT;
-- Pondělí týdne, za který už kapitán poslal souhrn pokut (jednou týdně).
ALTER TABLE fine_schedules ADD COLUMN summary_week TEXT;
