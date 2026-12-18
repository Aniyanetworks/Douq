# Craft Mountain – Toast → n8n → GHL Member Benefits

## What's in this package
| File | Purpose |
|---|---|
| `1-toast-ghl-member-benefits.json` | Main workflow: Toast webhook → detect perk → find member by mug # → update GHL / alert |
| `2-monthly-perk-reset.json` | Runs 00:05 on the 1st (Denver time): sets every "Redeemed" status (free pour, 4-pack) back to "Available" |
| `3-helper-list-ghl-field-ids.json` | Run once to get the GHL custom field IDs for the Config node |
| `test-payload-free-pour.json` | Fake Toast order (mug 037 + Free Monthly Pour) for testing |
| `counter-app/` | A second staff site (green "Member Counter" design) with the same features as `bar-app`; see its README |

## How it works
Bartender rings up a benefit item and types the mug number (e.g. `037`) as the tab name → Toast sends `order_updated` → n8n:
1. Ignores normal orders, open checks, other restaurants (and test-mode orders if enabled)
2. Finds benefit items/discounts by GUID and reads the mug number from `tabName` (`037`, `37`, `#037`, `Mug 37` all work)
3. Searches GHL for the contact whose **Mug Number** field matches
4. Decides:
   - **update** – marks the perk used (Period, Status, Date, Toast Order ID) + adds a note
   - **ignore** – Toast re-sent the same order (duplicate webhook)
   - **alert** – no mug number, unknown mug number, two members with the same mug, or perk already used this month
   - **void** – if the benefit item is voided in Toast, the perk goes back to Available
5. Month comes from Toast's `businessDate`, so a late-night Sept 30 pour counts as September

## Setup

### 1. GHL (Archimedes sub-account)
Create these contact custom fields (folder "Member Benefits"):

| Field | Type |
|---|---|
| Mug Number | Single line (unique per member, e.g. `037`) |
| Free Pour Period | Single line |
| Free Pour Status | Dropdown: `Available`, `Redeemed` |
| Free Pour Redeemed Date | Date |
| Free Pour Toast Order ID | Single line |
| 4-Pack Period / Status / Redeemed Date / Toast Order ID | Same as above |
| Initial Pour Date / Initial Pour Toast Order ID | Date / Single line |

Fill in **Mug Number** for every member and set both statuses to **Available**.

Create a **Private Integration token** (Settings → Private Integrations) with scopes: `contacts.readonly`, `contacts.write`, `locations/customFields.readonly`.

### 2. n8n credential
Credentials → New → **Header Auth**
- Name: `Authorization`
- Value: `Bearer <your GHL private integration token>`

After importing, open every GHL HTTP node (Find Member, Update Member Fields, Add Note, Find Redeemed Members, Set Status, Get Custom Fields) and select this credential. The **Send Alert** node needs no credential.

### 3. Import and configure
1. Import all 3 workflows (Workflows → Import from file).
2. In the helper workflow, replace `REPLACE_WITH_GHL_LOCATION_ID` in the URL and run it. It lists every custom field with its ID.
3. Open **Config** in the main workflow and fill in:
   - `LOCATION_ID`
   - `FIELD_IDS.mugNumber`
   - `BENEFIT_FIELDS` (the Period / Status / Date / Order ID field IDs)
   - `BENEFITS`: replace `REPLACE_WITH_FREE_MONTHLY_POUR_GUID` with the real GUID (menu lookup), add mug/merch GUIDs if they exist
   - `ALERT_WEBHOOK_URL`: a Slack incoming webhook, or a GHL Inbound Webhook workflow that sends an internal notification
4. Open **Build Reset Requests** in the reset workflow and fill in `LOCATION_ID` and the two Status field IDs.

### 4. Test (no POS needed)
1. Create a test contact in GHL with Mug Number `037`, Free Pour Status `Available`.
2. Put the real Free Monthly Pour GUID into `test-payload-free-pour.json`.
3. In the main workflow click **Test workflow**, then send the payload to the **test URL**:
```powershell
Invoke-RestMethod -Method Post -Uri "https://YOUR-N8N/webhook-test/toast-benefits" -ContentType "application/json" -InFile "test-payload-free-pour.json"
```
4. Check the contact: Free Pour Period = `2026-09`, Status = Redeemed, note added.
5. Send the same file again → nothing changes (duplicate).
6. Change `"guid": "test-order-0001"` to `test-order-0002` and send → double-redemption alert.
7. Change `tabName` to `999` → "no member found" alert. Remove it → "no mug number" alert.
8. Change `paymentStatus` to `OPEN` → ignored.
9. Run the reset workflow manually → status back to Available.

### 5. Go live
1. Activate both workflows.
2. Toast Web → Integrations → Toast API access → Webhooks: edit the subscription (or create a new one) with the **production URL**: `https://YOUR-N8N/webhook/toast-benefits`.
3. One test at the bar with Test Mode on: ring **Free Monthly Pour**, tab name `037`, close the check.
4. After go-live, set `IGNORE_TEST_MODE: true` in Config.

### Optional: verify Toast's signature
Copy the subscription **Secret** from Toast into `TOAST_WEBHOOK_SECRET` and set `VERIFY_SIGNATURE: true`. Self-hosted n8n needs `NODE_FUNCTION_ALLOW_BUILTIN=crypto`. Test once with a real Toast order after enabling it. If it rejects valid orders, set it back to `false` and tell me.

## Notes
- Every Toast order reaches n8n, but only benefit orders call GHL, so GHL usage stays low.
- Double redemptions are **flagged after the fact**; Toast can't block them at the register.
- Mug pricing (24oz beer at the 16oz price) and merchandise 10% are **unlimited, any visit**: they are never blocked or reset. Each item sold gets a member note and a Perk Log row (event *Used*), and the counter site shows how many times they were used. Only the Free Monthly Pour and 50% off 4-Pack are once per month (reset on the 1st, no rollover).
- Insider / VIP tiers: add their items to `BENEFITS`, `BENEFIT_KINDS` and `BENEFIT_FIELDS` when they launch.

## Mug orders (workflow 4 + bar site)
A new member gets a mug **number** from workflow 4, but no mug is ordered automatically. When a member wants one, staff open the member in the bar site and press the first step of the **Mug Order Pipeline** ("Ordered by Member"). That sets Mug Status = `Requested` and the tag `ordered by member`, which starts the vendor flow (see **Vendor mug orders**, workflow 9).

A Toast sale of the **Member Mug** item also starts the order (workflow 1), but only when the member has no mug status yet.

Staff then move the pipeline on to `Received` and `Delivered` (or `Cancelled`) from the bar site; the vendor's confirm link moves it to `Ordered` ("Order Processing by Vendor").

Setup: create the **Mug Status** dropdown field in GHL (`Requested`, `Ordered`, `Received`, `Delivered`, `Cancelled`), then paste its ID into `MUG_STATUS_FIELD` in the Config node of workflow 6.

## Partner invite (workflow 8)
The signup form has an optional "Add a spouse or partner" checkbox plus four Partner fields. When it is ticked:
1. A GHL workflow (trigger: this form submitted, Add Partner = Yes) posts the member's contact id to the `partner-invite` webhook of workflow 8.
2. Workflow 8 creates (or updates) the partner contact: tag `partner-invited`, Partner Status = Invited. The partner's own Partner fields hold the **member's** name, email and phone, so the invite email can say "join Essential Members with <member>".
3. A GHL workflow on the tag `partner-invited` runs for the partner: moves a card into the Partner Conversion pipeline (stage Invited) and sends the invite email.

A partner who already has the `mug-club-member` tag is left alone. The invite is email-only: the partner has not given SMS consent.

## Vendor mug orders (workflow 9)
When a member's mug is ordered (status **Requested**, shown as "Ordered by Member"), the order goes to the vendor without the bartender. Every email and notification is sent by GHL:
1. The vendor (Arcane Engraving) is a GHL **user** with a restricted role. The GHL workflow on the tag `ordered by member` posts the member's contact id to the `mug-order` webhook of workflow 9.
2. Workflow 9 creates a signed **Start processing** link and saves it in the member's custom field **Vendor Order Link**.
3. The GHL workflow waits a minute, then sends an **Internal Notification email** to the vendor user with the mug number, the member name and that link.
4. The vendor opens the link and presses the confirm button. Workflow 9 sets the status to **Ordered** ("Order Processing by Vendor"), adds a note and the tag `order processing by vendor`, so the member message goes out from GHL.
5. The bartender only marks **Received** and **Delivered** in the bar site.
6. Follow-ups are plain GHL steps: wait 1 day and, if the status is still Requested, send "Reminder 1" to the vendor user (same link); wait again for "Reminder 2" and a notification to staff. Once the status changes, the If/Else stops them.

Setup: create the member custom field **Vendor Order Link**, set its id, `SECRET` (30+ random characters) and the web address in the `CFG` and `CFG Confirm 2` nodes of workflow 9, and activate it.

## Founding Members: spots alert and Plus One (workflows 10 and 11)
The Founding Membership is limited to 50 people. Both a member and a partner count as one Founding Member each.

**Workflow 10 - Founding Spots Alert.** Every 10 minutes it counts contacts tagged `founder` or `pre founder` (each person once). At 48 and again at 50 it posts to a GHL Inbound Webhook workflow ("Founding Spots Alert (internal)"), which emails and texts all users: stop the campaign. Each alert is sent once, and again only if the count drops below the level and comes back. Config: `TOTAL_SPOTS`, `ALERT_AT`, `COUNT_TAGS`, `ALERT_WEBHOOK_URL`.

**Workflow 11 - Founding Plus One.** The Founding Membership + One form collects the member and the partner. A GHL workflow ("Founding Plus One - add partner (n8n)", trigger: order form submitted in the Founding Membership funnel with Partner Email filled) posts the member contact id to the `founding-plus-one` webhook. Workflow 11 then:
1. Adds the `founder` tag to the member.
2. Creates the partner as their own contact with tags `founder` and `founding-partner` (their Partner fields point back at the member).
3. Calls workflow 4 for the partner: own F mug number, own perks, member tag.
A partner who already has the `mug-club-member` tag is left alone. The partner stays a member if the first member cancels.

## Founders text campaign in batches (workflow 12 + counter app)
The Founders Essential Text Blast (GHL) is sent in 6 batches of about 480 contacts so each day stays under the 500-a-day text limit.
- **Audience:** phone not empty, SMS DND not set, not tagged as an enrollee of the earlier campaign. Each contact carries a tag `founders-batch-1` ... `-6`, and a smart list "Founders Text - Batch N" shows each batch.
- **Starting a batch:** the GHL workflow starts when a contact is given the tag `founders-send`. The counter app (Campaign tab) calls the bar site API (`campaign-send`), which calls workflow 12; workflow 12 adds `founders-send` to that batch.
- **Safety:** a batch can be started once, and only one batch a day (enforced in workflow 12). Config: `SECRET` (the same value is in workflow 6), `BATCHES`, `TEXT_TAGS`, `TIMEZONE`.
- **Monitoring:** the Campaign tab shows each batch with how many members have the `founders-text-1/2/3-sent` tags (added by the GHL workflow after each text). Members who already received Text 1 in an earlier send are flagged before a batch is started.
- **Send a test:** the Campaign tab can start the same texts for the test contact only (an email and phone typed in the app, default test.user01@mail.com and +1 437-529-3053; `TEST_DEFAULT` in workflow 12). It removes and re-adds `founders-send` on that contact.
- **New batch:** "Check for new contacts" counts members who could be texted but are not in a batch yet (phone, SMS DND not set, not an earlier enrollee); "Create batch" tags up to 490 of them with the next `founders-batch-N` tag. Make a matching smart list in GHL (Tag is `founders-batch-N`) to see it there.

## Christmas Special 2026 (workflows 12 and 13 + counter app)
Runs December 15-25. Pages: `/christmas` (Essentials offer) and `/christmas-partner` (choose one or two people). Checkouts:
| Page | Price | Tag added |
|---|---|---|
| `/christmas-join` | $15.99/month, one person | `essential-christmas-individual` |
| `/christmas-couple-join` | $23.98/month, member + spouse/partner (partner name and email on the form) | `essential-christmas-couple` |
| `/christmas-partner-join` | $7.99/month, partner add-on for existing members | `partner-special` |

All three prices are grandfathered: do not edit them. People tagged `christmas-2026-enrollee` (already joined) are skipped by the texts and emails. On Dec 26 turn off the $15.99 and $23.98 checkouts; existing subscriptions keep billing.
- **Texts: off for now.** GHL workflow "Christmas 3 - Campaign (you start a text batch)" (tag `christmas-send`) is in Draft, and the counter app hides the text batches and the Founders tab (`texts: false` / `hidden: true` in `counter-app/src/Campaign.jsx`).
- **Email schedule (workflow 17 → workflow 12), Mountain time:**

  | Send | When | Tag added | GHL workflow |
|---|---|---|---|
  | 1 | Fri Dec 18, 8:00 AM | `christmas-email-send` | Christmas 4 - First email |
  | 2 | Sat Dec 19, 8:00 AM | `christmas-resend-dec19` | Christmas 4 - First email |
  | 3 | Tue Dec 22, 7:30 AM | `christmas-resend-dec22` | Christmas 4 - First email |
  | 4 | Thu Dec 24, 8:00 AM | `christmas-lastchance-send` | Christmas 5 - Last chance email |

  Workflow 17 (`17-christmas-email-schedule.json`, timezone America/Denver) calls workflow 12 with `campaign-email` and the send number at each time. Workflow 12 (`EMAIL_SENDS` in Config) tags everyone with an email address, email DND off and no `christmas-2026-enrollee`; each send runs once and is refused more than 10 minutes before its time. Christmas 4 has one trigger per tag and allows re-entry; it adds `christmas-email-1-sent`. Christmas 5 has no wait step any more; it adds `christmas-email-2-sent`. Both skip anyone who has joined. The Campaign tab shows the sends with a countdown to the next one. To change a time, edit both `EMAIL_SENDS` (workflow 12) and the cron rules (workflow 17).

  **Test copy 1 hour before each send:** workflow 17 also runs at 7:00, 7:00, 6:30 and 7:00 and calls `campaign-scheduled-test` once per address in `TEST_SENDS` (workflow 12 Config). Each test adds that send's own tag to the test contact (removed first), so the test contact gets that send's email once and is not emailed again by the real send. Each test runs once and is refused more than 10 minutes early or after its send. The pipeline shows each test under its send. To change the gap, edit `TEST_BEFORE_MIN` and the workflow 17 cron rules.
- **Essentials checkout:** GHL workflow "Christmas 1 - Essentials purchase $15.99 (someone buys Essentials)" tags the buyer and calls workflow 4.
- **Partner checkout (workflow 13):** GHL workflow "Christmas 2 - Partner purchase $7.99 (a member buys the partner add-on)" posts the member's contact id to the `christmas-partner` webhook. Workflow 13 creates the partner as an Essentials member with their own number.
- **Couple checkout:** GHL workflow "Christmas 6 - Couple purchase $23.98 (someone buys for themselves and a partner)" tags the buyer, calls workflow 4 for the buyer's number, then posts to `christmas-partner` so workflow 13 creates the partner.
- **Shared phone guard (workflow 13):** if the partner's phone is the member's phone, the partner is saved without a phone. If GHL still matches the member's own contact, nothing is changed and the member gets the tag `christmas-partner-review` for a manual check.
- **Partner phone already taken (workflow 13):** GHL won't put a phone on two contacts, so if the partner's phone already belongs to another contact (often a phone-only lead from an SMS import), the partner is saved without it. The partner still gets their mug number, and the member gets the tag `christmas-partner-review` so someone can sort out the phone by hand.

## Partner details follow-up (workflows 14, 15 and 16)
For members who paid for the partner add-on but whose partner was never registered.
- **Who:** only members tagged `partner-details-needed` (smart list "Partner Details Needed"). The tag is added by hand.
- **Sending reminders (counter app, Campaign tab → "Partner details"):** lists everyone tagged `partner-details-needed` with how many reminders they have had (0 of 4) and whether their partner registered. Staff send a test email, remind one member, or "Send to all who can be reminded". Each send goes through workflow 6 to **workflow 16** (`partner-details-campaign` webhook), which removes and re-adds `partner-details-reminder` plus the count tag `partner-reminded-N`, so the GHL email "Partner Details Reminder - Email" runs again. Members with a registered partner, no email, `partner-details-no-reply` or all 4 reminders are skipped.
- **Workflow 14, Tuesdays 10:00 Denver (automatic reminders, off):** adds `partner-details-reminder` to each of them, which starts the GHL email "Partner Details Reminder - Email" (published Dec 16). It stops when the partner is registered, or after 4 reminders (`MAX_REMINDERS`); then the member gets `partner-details-no-reply`. Reminders are held while `REMINDERS_ON` is `false` (the current setting); registered partners are still cleaned up.
- **Form:** "Craft Mountain Mug Club - Partner Details (add-on paid)". The GHL workflow "Partner Details Submitted - add partner (n8n)" posts the partner's contact id to the `partner-details` webhook of workflow 15.
- **Workflow 15:** finds the member by the email typed on the form, gives the partner the same tier, calls workflow 4 (own mug number and perks) and stops the reminders. The form is public, so a member without `partner-details-needed` never matches. Anything unclear is tagged `partner-details-review` with a note, and no membership is created.
- **Alerts:** GHL workflow "Partner Alert to Doug (internal)" emails Doug when a contact gets `partner-details-no-reply` or `partner-details-review`.
