# VOICE MATCH LAB — public password-protected ranking

No account or OAuth configuration is required. The live Seoul Supabase project is already configured. The public client uses the project URL and publishable key in ranking-config.js.

For a fresh project:
1. Apply ranking-schema.sql in the SQL Editor.
2. Privately provision the singleton vml_private.master_password row with a salted bcrypt hash. Never commit the password or its hash to this repository. Only administrators with database access can rotate it.
3. Set ranking-config.js to the project URL and publishable key. Never use service_role/secret credentials.
4. Test anonymous publishing, both public audio clips, wrong password rejection, individual deletion, admin-selected deletion, and admin-all deletion. The old Google-auth write RPCs are revoked in the live project's migration.

A publisher chooses and confirms a per-entry deletion password (at least six characters, at most 72 UTF-8 bytes). It is never returned by the API. It is salted and hashed in the private database. The master password can delete any single, selected, or all entries. Five failed attempts per entry or admin scope in a five-minute window are permitted before temporary blocking; browser UI visibility does not authorize deletion. No password recovery is provided for personal posts. The administrator can delete entries if a password is lost.

Publishing transfers two 24 kHz mono WAV analysis clips (first 45 seconds, uncorrected) and scores. Publish only material you have permission to share. Nicknames are public; email is not requested. Removal deletes the metadata and both audio blobs atomically. Existing downloaded copies cannot be recalled. The beta stores audio in Postgres bytea with a 300 MiB combined raw audio budget and 2,000 entry ceiling to reduce free-project quota pressure. Monitor database quota and bandwidth; consider Storage and spam controls if usage grows. Browser scores are self-submitted and no anti-cheat verification exists.
