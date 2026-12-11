-- Super Admin can be stored as a membership role (set in the database only; the app never gives it).
ALTER TYPE "OrgRole" ADD VALUE IF NOT EXISTS 'SUPER_ADMIN' BEFORE 'ADMIN';
