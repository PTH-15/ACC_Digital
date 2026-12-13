-- WARNING: only for databases created BEFORE Class 7 support, and only if you have not started the newest version yet.
-- Running it on a newer database would drop the roll no, batch, school and phone columns.
-- Run once on an existing database so Class 7 can be added (safe to run twice).
CREATE TABLE students_new(id INTEGER PRIMARY KEY,name TEXT NOT NULL,class INTEGER NOT NULL,code TEXT UNIQUE NOT NULL,pcode TEXT UNIQUE NOT NULL);
INSERT INTO students_new SELECT id,name,class,code,pcode FROM students;
DROP TABLE students;
ALTER TABLE students_new RENAME TO students;
