import { defineEnv, string } from 'void/env';

// Server-side secret, set with `void secret put PIT_BOSS_PASSWORD` (local: .env). No default on purpose.
export default defineEnv({
  PIT_BOSS_PASSWORD: string(),
});
