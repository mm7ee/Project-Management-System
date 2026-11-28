-- Ask AI, phase (e) (docs/assistant-plan.md): the model registry. Platform-wide (not an organisation's): which
-- models Ask AI may use, what each is good at, what it costs, whether it can call tools and whether the data stays
-- on Cloudflare. Platform Administrators change it from the platform console (no code change to add a model); the
-- app only reads it. src/data/models.js routes requests across it.
-- Starting set, checked in Cloudflare's catalogue and the providers' documentation on 2026-11-28:
--   Workers AI: Llama 4 Scout (balanced, the model Ask AI has used), GLM 4.7 Flash (fast), Gemma 4 26B (long
--   documents and reasoning), GLM 5.2 (deep reasoning: seen only in Cloudflare's changelog, so off until checked).
--   External, through Cloudflare AI Gateway (Unified Billing): Claude Sonnet 5.5, Claude Haiku 5.5, GPT-5.5,
--   Gemini 3.6 Flash. Off: a Platform Administrator turns one on after checking it, and an organisation must still
--   allow data to leave Cloudflare (phase f) before its people can use it.
-- Reverse: migrations/down/0032_ai_models.down.sql.
CREATE TABLE ai_models (
  id            TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9.-]{1,59}$'),
  provider      TEXT NOT NULL CHECK (provider IN ('workers-ai', 'anthropic', 'openai', 'google')),
  model         TEXT NOT NULL CHECK (length(model) BETWEEN 3 AND 120),
  label         TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 60),
  strengths     TEXT NOT NULL DEFAULT '[]' CHECK (left(strengths, 1) = '['),
  context       INTEGER CHECK (context IS NULL OR context > 0),
  cost_in       NUMERIC(10, 4) CHECK (cost_in IS NULL OR cost_in >= 0),
  cost_out      NUMERIC(10, 4) CHECK (cost_out IS NULL OR cost_out >= 0),
  tool_calling  INTEGER NOT NULL DEFAULT 1 CHECK (tool_calling IN (0, 1)),
  on_cloudflare INTEGER NOT NULL CHECK (on_cloudflare IN (0, 1)),
  enabled       INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  position      INTEGER NOT NULL DEFAULT 100,
  note          TEXT CHECK (note IS NULL OR length(note) <= 300),
  updated_at    TEXT NOT NULL,
  updated_by    TEXT
);
-- The app only reads it (new tables otherwise get full access by 0014's default privileges); the platform console
-- changes it on the owner connection.
REVOKE ALL ON ai_models FROM pulse_app;
GRANT SELECT ON ai_models TO pulse_app;

INSERT INTO ai_models (id, provider, model, label, strengths, context, cost_in, cost_out, tool_calling, on_cloudflare, enabled, position, note, updated_at) VALUES
  ('llama-4-scout', 'workers-ai', '@cf/meta/llama-4-scout-17b-16e-instruct', 'Llama 4 Scout', '["balanced","extraction"]', 131000, 0.27, 0.85, 1, 1, 1, 10, NULL, '2026-11-28T00:00:00.000Z'),
  ('glm-4.7-flash', 'workers-ai', '@cf/zai-org/glm-4.7-flash', 'GLM 4.7 Flash', '["fast"]', 131000, 0.0605, 0.40, 1, 1, 1, 20, NULL, '2026-11-28T00:00:00.000Z'),
  ('gemma-4-26b', 'workers-ai', '@cf/google/gemma-4-26b-a4b-it', 'Gemma 4 26B', '["long","reasoning"]', 256000, 0.10, 0.30, 1, 1, 1, 30, NULL, '2026-11-28T00:00:00.000Z'),
  ('glm-5.2', 'workers-ai', '@cf/zai-org/glm-5.2', 'GLM 5.2', '["reasoning","long"]', 262000, NULL, NULL, 1, 1, 0, 40, 'Seen in Cloudflare''s changelog only: check the catalogue and its price before turning it on.', '2026-11-28T00:00:00.000Z'),
  ('claude-sonnet-5.5', 'anthropic', 'anthropic/claude-sonnet-5-5', 'Claude Sonnet 5.5', '["reasoning","long","extraction"]', NULL, NULL, NULL, 1, 0, 0, 50, 'Through AI Gateway. Check tool calling on the gateway and the price before turning it on.', '2026-11-28T00:00:00.000Z'),
  ('claude-haiku-5.5', 'anthropic', 'anthropic/claude-haiku-5-5', 'Claude Haiku 5.5', '["fast"]', NULL, NULL, NULL, 1, 0, 0, 60, 'Through AI Gateway. Check tool calling on the gateway and the price before turning it on.', '2026-11-28T00:00:00.000Z'),
  ('gpt-5.5', 'openai', 'openai/gpt-5.5', 'GPT-5.5', '["reasoning","balanced"]', NULL, NULL, NULL, 1, 0, 0, 70, 'Through AI Gateway. Check tool calling on the gateway and the price before turning it on.', '2026-11-28T00:00:00.000Z'),
  ('gemini-3.6-flash', 'google', 'google-ai-studio/gemini-3.6-flash', 'Gemini 3.6 Flash', '["fast","long"]', NULL, NULL, NULL, 1, 0, 0, 80, 'Through AI Gateway. The provider prefix (google-ai-studio/ or google/) and tool calling need checking.', '2026-11-28T00:00:00.000Z');
