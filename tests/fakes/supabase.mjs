// src/lib/supabase/admin.ts in tests: the in-memory database the test built (helpers.mjs setup()).
export const createAdminClient = () => globalThis.__cs.db
