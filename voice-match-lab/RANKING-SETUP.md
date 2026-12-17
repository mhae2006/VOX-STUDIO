# VOICE MATCH LAB v0.9 — public ranking setup

GitHub Pages hosts the frontend only. Create a dedicated Supabase project, then:
1. Run ranking-schema.sql in Supabase SQL Editor. Run the administrator INSERT at the bottom separately, replacing YOUR_ADMIN_EMAIL with the designated Google account. The email must remain in the private database, not this public repo.
2. Configure Google OAuth web client in Google Cloud. Set the authorized redirect URI to the callback URL shown by Supabase Auth > Providers > Google. Put the client ID and secret in the Supabase Google provider settings only. Enable Google; disable unused sign-in providers and anonymous sign-ins. Configure consent screen / test users or publish as appropriate.
3. In Supabase Auth URL Configuration set Site URL and allowed redirect URL to https://mhae2006.github.io/VOX-STUDIO/voice-match-lab/ (exact trailing slash).
4. Edit ranking-config.js with the Project URL and public publishable key (or legacy anon key). Never use service_role/secret credentials. Commit to main.
5. Verify on separate Google accounts: upload own A/B, play both as signed-out viewer, delete own, verify other-user deletion denied, verify admin batch delete. Test on iPhone Safari too. Do not use real user data until access checks pass.

Publishing explicitly transfers the two 24 kHz mono WAV analysis clips (first 45 seconds, uncorrected) and scores to the database. Public listening is intentionally enabled; only upload material you have permission to publish. Names are nicknames, not account emails. A user may have up to 10 entries. Delete RPC removes the metadata and both audio blobs atomically via cascading foreign key. Existing downloaded copies cannot be recalled. The small beta stores audio in Postgres bytea for atomic deletion; monitor database quota and bandwidth, migrate to object storage for scale. Browser-computed scores are self-submitted, not anti-cheat verified. No production backend or Google credentials are configured by this repository.

Official docs: https://supabase.com/docs/guides/auth/social-sign-in/auth-google
https://supabase.com/docs/guides/auth/redirect-urls
