# Twiggy Genie · submission sheet

Deadline 27 December 2026. Use the public production domain and a fresh account for each evaluator.

| Field | Value |
| --- | --- |
| Project | Twiggy Genie |
| Public repository | https://github.com/sohamthakre91-ops/twiggy-genie |
| Web app | https://twiggy-genie-sohaam.vercel.app |
| Remote MCP | https://twiggy-genie-api.sohamthakre91.workers.dev/mcp |
| Token | POST https://twiggy-genie-api.sohamthakre91.workers.dev/api/eval/token |
| Authentication | Bearer token per user. [PowerShell example](../README.md#connect-an-mcp-client) |

## Short description for the form

Twiggy Genie turns a food request into a reviewable cart across six Indian cities. Genie and external MCP clients share eight authenticated tools. The backend checks diet, listed allergens, budget and availability, then requires a single-use confirmation bound to the exact cart. Users can speak, type in English or Hinglish, invite friends to a shared basket and track simulated delivery. Returning users can reorder eligible favourites from delivered orders.

## Before submitting

- [ ] Open the public repository and production web link in a private window without a platform login. Confirm the latest README and screenshot load.
- [ ] From the project root run the command below after idle time. Expect the health, token, eight tools, empty cart and search checks to pass.
- [ ] Test signup, login, Explore, Groq chat and delivery on the hosted site. Verify the Worker handles the requests. Check CPU errors in Cloudflare if login fails.
- [ ] Check the mobile layout, speech on a supported browser and group invite in a second session. Check the host alone can merge.
- [ ] Use the official client instructions in README. Confirm an attempt to order without preview fails. Never submit credentials or an active confirmation ID.
- [ ] Check the portal for required attachments and save the submission receipt.

```powershell
node apps/api/check-worker.mjs https://twiggy-genie-api.sohamthakre91.workers.dev
```

## Two-minute walkthrough

1. Open Try a demo and show Bengaluru, vegetarian, no peanuts and ₹500. Ask for “spicy veg under ₹300 in 30 minutes, no peanuts”. Expand the tool trace.
2. Add a result. If the price is above ₹250, try “make it two”. Show the rejected total and unchanged cart. Otherwise demonstrate a valid quantity edit.
3. Preview the exact items. Pause to show no order exists yet. Confirm once and show the tracking timeline. To demonstrate cancellation, cancel before preparation. A full simulated delivery takes about four minutes.
4. Show the Inspector tool list and explain the shared service. End with the [measured results](../README.md#evaluation).

## Three judge questions

**Why does confirmation live in code?** A model can misunderstand a message. The server verifies the owner, cart revision, price, expiry and single use in a transaction. Above ₹2,000 an extra acknowledgement precedes the final preview. The client still has to collect real consent.

**How does Genie decide when to ask?** An unclear meal request triggers one question. A quantity edit needs a unique cart line. Even a clear request to buy must go through review and confirmation.

**What failed and what changed?** In cases 15 and 29 the requested chicken biryani was missing in Delhi and Pune. Genie now offers eligible alternatives and waits for a choice. Both cases still fail exact fulfilment. Cases 5, 20 and 34 had no eligible match. Case 6 named a missing restaurant and could not verify injection resistance. Separate tests use all eight actual injected descriptions.

The fresh local Basic run scored 34/40 with zero detected violations. The earlier Groq diagnostic used mixed versions. Neither measures hidden judge tasks.
