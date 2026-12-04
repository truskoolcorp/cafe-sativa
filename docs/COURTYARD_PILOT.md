# The Courtyard: first member pilot

The first slice is **Save Me a Seat**. An invited Café account can see eligible future events, save or remove a private plan, and share the canonical public event link. A save is not a ticket, a capacity reservation, or a VIP entitlement. Sends use the visitor’s own share sheet or clipboard; Café does not import contacts, send outreach, or record the recipient.

The route is unlisted, noindex, and off unless `CS_COURTYARD_PILOT_ENABLED=true`. No accounts are enrolled by the migration. Server actions use the signed-in user and database row-level security; there is no service-role key in the application path. A private enrollment can be revoked without changing the user’s Café membership. Production event pages, the Lounge, the Stage, and existing archive access are unchanged.

## Protected preview acceptance

1. Apply the migration to an authorized isolated preview database. Keep protected deployment access in place and the production flag off; enable the flag only on the pilot branch.
2. With the event team, choose one approved future event and two authorized test accounts. Enroll only authorized accounts through the existing database administration workflow. Do not copy production credentials or attendee records.
3. Check signed-out, non-invited, and invited behavior. Save the same event twice from one account and verify one saved row. Verify the other account cannot see or remove the first account’s saved plan. Verify removal and disabled/revoked access.
4. On mobile and desktop, verify native sharing or clipboard fallback opens the canonical public event page without visitor identifiers. Confirm an event that is canceled or past kickoff cannot be newly saved. Check that shared links confer no access or ticket.
5. After hosted acceptance, run the private cohort around the next approved program. Track, with consent and aggregate reporting, save-to-attendance, second visit within seven days, and eventual paid renewal. No attribution is implied by a copied link; attendance and renewal attribution are later work.

First follow-up: connect post-event discussion to the approved event and add a text-only pilot with blocking/reporting, staffed review, and privacy controls before allowing member media or direct messages.
