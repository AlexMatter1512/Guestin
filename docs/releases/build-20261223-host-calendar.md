# Guestin edge build · 23 December 2026

Compared with the previous edge build `build-20261118-kross-settings` (f81536d). Since stable `v0.5.0`, this build also includes the earlier KrossBooking reservation details, per-user field settings and breakfast prefills for supported booking imports.

## Host changes

- Tap the date heading to open the calendar. The selected day renders first and calendar dots load in the background. Swipe to preview adjacent days, including longer lists, or tap Go to today to return. A Today label keeps the heading height consistent.
- Mobile navigation floats above the screen edge. The create button and guest/staff controls sit above it on the code and notification lists.
- Code lists default to non-revoked codes. Edit and Revoke are available in the row menu. Revocation requires confirmation in the app.
- A new code with a matching name or shared room door on the same property-local date triggers a warning, even for separate checkout and check-in times. Common doors are excluded from door conflicts. Review the creator for a single match or open the earliest conflicting date.
- Open full activity at any list length. Events are grouped by local day with the latest day expanded.
- Save unfinished codes before reloading. The host app opens the list instead of recovering saved drafts, including offline drafts.

## Door configuration and compatibility

Owners can add, rename, edit, switch and remove named webhooks per door. Only the active request runs for tests and guest openings. Credentials remain encrypted and owner-only on reads. Backups and door transfers preserve the configurations. Existing single webhooks work without a database migration. Clients reading named configurations must support the new active index and profiles array.

## Local validation

Type checks, 183 Bun tests, production builds and mobile Chrome checks passed. Browser checks covered swiping both ways, taller previews, the Today label and revoke confirmation using an isolated database and fake adapter.
