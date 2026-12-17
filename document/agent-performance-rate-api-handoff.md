# Agent Performance: Rate API migration handoff

**Goal:** Restore the Agent Performance section in production after retiring `RATE_DATABASE_URL`. Keep the Monthly comparison, Day/Week comparison, and Sales Tier view working as they do today. The CRM backend will call the Rate API and keep the existing browser endpoints, filters, totals, and exports. Historical Excel imports will continue to come from the CRM database.

## 1. What we need from the Rate API team

| Deliverable | What to send |
| --- | --- |
| API documentation | OpenAPI spec or endpoint documentation, staging and production base URLs, and example requests and responses for the three data needs below. Please identify the existing endpoints that fit; the names used in this document are descriptive. |
| Server access | Authentication method, read permissions, and any IP allowlist or private-network requirements. Provision a staging service credential and configure the production credential through the CRM hosting secret store. Share the setup instructions without sending credential values in the handoff. |
| Data coverage | Confirm which Rate tenant or business the CRM should read, earliest available live date, timezone and date formats, currency and amount units, decimal precision, and how booking edits or cancellations appear in the API. Confirm whether Rate agent IDs and codes match the ones already stored in the CRM and supply an old-to-new mapping if they changed. |
| Request limits and errors | Date-range and page-size limits, pagination and ordering rules, rate limits, expected freshness, and error responses. Include examples for an empty result and a paginated result. |
| Reconciliation data | A dated legacy report export or a Rate-approved reference dataset: monthly totals and rows by agent/program, plus Day/Week totals by agent and sales assignment for the same dataset. Include the exact filters and date ranges used. If the legacy database is already unavailable, a saved export or a verified sample is enough. |

## 2. Data the CRM needs

### Monthly comparison and Sales Tier: sales by trip date

The preferred API response is **one row per trip month × Rate agent × route**, with `tripMonth` (`YYYY-MM`), `agentId`, `agentCode`, `agentName`, `routeName`, and `allocatedRevenue`. A stable program code can replace the route name if the Rate team supplies a mapping to the seven existing CRM programs and confirms that it produces the same groups. The API should support a month or trip-date range so the Sales Tier view can read multiple months.

We also need a list of **months with confirmed trips**, from the live cutoff through the current month in `Asia/Bangkok`. The existing month list is calculated before program exclusions and CRM owner or agent filters. A month is available if it has a confirmed trip, even if no rows match the selected filters. The CRM currently starts live reporting after the last month in `agent_program_monthly_performance`; the screenshot showed August 2026 as the first live month. Please confirm the API covers that period.

**Revenue rules to match:**

- Include bookings with status `confirmed`. Use the **trip date** for the reporting month.
- A booking with one trip assigns its full booking total to that trip. For multiple trips, allocate `booking total × trip subtotal ÷ sum of all trip subtotals`. If the subtotal sum is zero or negative, divide the total evenly across all trips. The current calculation treats missing totals and subtotals as zero.
- Compute the split across **every trip on the booking** before applying date or program filters. For example, a ฿10,000 booking with a ฿4,000 November trip and a ฿6,000 December trip contributes ฿6,000 to December. Trips on excluded routes still count in the split; their shares are omitted from the report. Preserve precision through aggregation.
- The CRM maps routes to Whale Shark/Maiton, Similan, Phi Phi Special, Surin, Krabi + Phang Nga, Nyaung Oo Phee, and Se La Va. It skips unmapped routes and rows without a Rate agent ID. It matches a Rate agent to a CRM customer using the Rate agent ID first, then the agent code against the CRM reference code. CRM customer records supply the monthly sales owner and the **Unassigned** filter. A CRM `sales` user sees only their assigned agents in the monthly comparison.

**If the API only exposes raw bookings:** We can calculate the same result with booking ID, status, total, agent ID/code/name, and each trip’s stable ID, date, subtotal, and route name (or route ID plus a route lookup). A trip-date query must let us retrieve **all** trips for any matching booking, including trips outside the requested range. A response containing only matching trip lines and the booking total is insufficient unless it includes the already allocated revenue or the full-booking subtotal sum and trip count.

### Day/Week comparison: sales by booking date

This mode uses a different measure. The preferred response is **one row per agent for each requested inclusive date range**, with Rate agent ID/code/name, the agent's current Rate sales rep ID/name, and confirmed booking revenue. It sums each booking total once and the legacy query returns the per-agent sum as a whole number. It uses the **booking date**, falling back to the creation date when the booking date is missing or blank. If the API returns timestamps, provide the date-selection timezone and a boundary example so we can verify the same dates are included.

If using raw data, provide booking ID, status, total, booking date, creation date, agent ID/code/name, and the agent’s Rate sales rep ID/name or a lookup for it. We also need to resolve a CRM staff user to a Rate sales rep by CRM email or `user_code` (currently matched against Rate rep ID, code, or name). An API lookup or a maintained, verified CRM-to-Rate rep mapping can supply this. The existing Day/Week report scopes staff to their matched Rate rep and returns no rows for an unmatched staff user. Monthly ownership comes from CRM assignments instead.

## 3. What we need from the CRM and deployment owners

- Confirm the production service/environment, who can set its secret variables, and who will approve the result. Supply staging accounts or fixtures for a broad-access user, a sales user with assignments, and an unmatched staff user.
- Confirm the intended scope for the live release. This handoff covers the **Agent Performance section**, including the shared Sales Tier view. If the entire **Reports** screen must look the same, its other Rate-backed widgets also need replacements for agent, product, and sales volume, win rate, and monthly reports. [Those requests are listed in `Reports.jsx`](../web/src/pages/Reports.jsx#L148).
- Agree on how the page should behave during a Rate API outage. The integration should distinguish a failed or incomplete API response from a legitimate empty result so an outage cannot appear as zero sales.

## 4. Implementation and production acceptance

The CRM work is to replace the Rate SQL calls behind [`liveMonths()` and `liveRows()`](../server/src/live-performance.js), the [Day/Week report](../server/src/routes/report-weekly.js), and the [sales-rep lookup used by that report](../server/src/rate-scope.js). The [monthly comparison and Sales Tier endpoints](../server/src/routes/report7m.js) continue to combine live Rate data with CRM history using their existing rules. The CRM’s own `DATABASE_URL` still serves imported data, customer links, and user accounts.

Before enabling the integration in production, verify:

- The month list and import-to-live cutoff match the reference. Compare an imported month with a live month, and compare the same month on both sides: the cards should match and the difference should be zero.
- Monthly card totals, agent/program rows, program/owner/search filters, and CSV/Excel exports match the reference. Check a booking split across months, a booking with an excluded route, and an unmatched agent. Use the December 2026 screenshot total of **฿9,450,964** only if the reference has the same booking snapshot, filters, and access scope.
- Day/Week totals match by agent for both date ranges, including the creation-date fallback and the start/end days. Verify broad-access, assigned staff, and unmatched staff behavior.
- Sales Tier totals, rankings, and tier assignments match for a range spanning both imported and live months. Verify complete pagination, a legitimately empty range, and an API failure in staging.

**Ready to start:** API documentation and example responses, working staging access, and confirmation of the tenant and historical coverage. **Ready to go live:** Reconciled totals and permissions, configured production secrets, and sign-off from the report owner.

## 5. Operation Backend endpoint review — 2026-12-17

The known production base is [`https://operationbackend-production.up.railway.app`](https://operationbackend-production.up.railway.app). Its [Swagger UI](https://operationbackend-production.up.railway.app/docs/) and [OpenAPI JSON](https://operationbackend-production.up.railway.app/docs/json) are public. The production health check reported commit `9fb0fe2`; the findings below use that revision and the deployed OpenAPI. The staging base, CRM tenant, and authenticated data coverage still need confirmation.

| CRM need | Existing API and fit |
| --- | --- |
| Monthly and Sales Tier | `GET /v1/bookings?from=2026-12-01&to=2026-12-31&status=confirmed&limit=50` is a raw-data candidate. The inclusive Bangkok service-date filter selects bookings with at least one trip in the window; the full response includes **all** their trips, including out-of-range trips, with `id`, `route_id`, `service_date`, and `subtotal`. `GET /v1/routes` supplies route names. Compute the allocation before clipping trips to the requested window and applying program exclusions. Full booking reads include passenger details; the preferred production contract is a report response with only the fields needed by the CRM. |
| Available live months | The same trip-date booking read can establish month availability from confirmed trip dates before agent or route filtering. `GET /v1/bookings/month-counts` cannot substitute: it groups a booking by its first trip or creation month and does not restrict the data to confirmed bookings. A report response can return available months alongside its rows. |
| Day/Week | No exact match was found. `GET /v1/bookings/sales-summary?basis=bd&from=2026-12-07&to=2026-12-13` excludes seat-releasing statuses rather than requiring `confirmed`, excludes internal free bookings, uses `booked_at` ahead of `created_at`, and reads bookings with trips. The raw booking list filters `from`/`to` by **trip** date; `/v1/bookings/recent` filters by **creation** date. Neither can reliably select the requested Day/Week data. Ask for a confirmed booking-date range read that counts each booking once, including bookings without trips if present in the reference. |
| Current assignment and rep lookup | `GET /v1/agents` returns `agents[]` with `id`, `code`, `name`, and `sales_id`; `GET /v1/sales` returns `sales[]` with `id`, `code`, `name`, `full_name`, and `email`. Use the full agent directory shape; `?names=all` omits `sales_id`. For example, an agent row with `"sales_id":"rep-demo"` joins to a sales row with `"id":"rep-demo"`. These endpoints are candidates subject to company-wide read access, current assignments, and staging verification. The importer preserves legacy agent IDs when it imports the directory, but that does not verify the CRM's actual customer links or current codes. |

`GET /v1/bookings/b2b-lines` allocates by passenger count and excludes B2C. `GET /v1/bookings/bd-lines` returns trip subtotals with its own allocation for unpriced trips, without the booking total. Neither implements the CRM's monthly allocation.

**Example booking responses.** These are abbreviated fixture examples for the existing full booking read. A local in-memory check verified the response fields, all-trip behavior, empty range, and cursor traversal; it did not verify live revenue.

```http
GET /v1/bookings?from=2026-12-01&to=2026-12-31&status=confirmed&order=asc&limit=1
Authorization: Bearer <approved staging token>
```

```json
{
  "bookings": [{
    "id": "booking_example",
    "status": "confirmed",
    "agent_id": "agent-demo",
    "booking_date": "2026-11-25",
    "total": 10000,
    "trips": [
      {"id": "trip-1", "route_id": "route-nov", "service_date": "2026-11-30", "subtotal": 4000},
      {"id": "trip-2", "route_id": "route-dec", "service_date": "2026-12-01", "subtotal": 6000}
    ]
  }],
  "total": 2,
  "next_cursor": "<opaque cursor>"
}
```

Pass `next_cursor` as `cursor` with the same filters and ordering. The last page omits `next_cursor`; an empty range returns `200 {"bookings":[],"total":0}`. The default order is ascending by creation instant, then booking ID. OpenAPI advertises a maximum page size of 100 and a default of 50; use 50 for staging checks and have the API owner confirm the supported cap and consistency across pages while bookings change. A December trip-date report gets ฿6,000 from this booking if its December route is mapped; a November 25 booking-date report gets ฿10,000 once.

**Access.** Production returned `401` without credentials for bookings, agents, and sales. Staff bearer auth exists, but the existing agent, guide, POS, and payment-read service keys do not cover these company-wide reporting reads. The Rate owner should confirm an approved staging identity and production read scope. If a new scope is needed, prefer a read-only scope restricted to the reporting and lookup data, with separate staging and production credentials. The CRM deployment owner can place the production credential directly in the CRM service's secret store after confirming the Railway service and environment. Rate limits, network requirements, and data freshness have not been confirmed.

**Reconcile the Day/Week boundary explicitly.** The legacy schema stores `bookingdate` and `createdat` as text, and the CRM SQL compares the fallback directly with bare date strings. A fallback value of `2026-12-13T09:30:00Z` sorts after `2026-12-13` and is omitted when that is the end date, even though its calendar day is December 13. Ask the report owner to confirm how the intended inclusive range should treat fallback timestamps and sign off on any difference from the saved legacy export. Also use a timezone-boundary fixture such as `2026-12-12T17:00:00Z` (December 13 at midnight in Bangkok), a booking with both dates present, and one whose `booked_at` differs from `created_at`.

**Proposed outage behavior for owner approval.** Return an explicit upstream error for a failed or incomplete live read. Do not substitute zero totals, an apparently successful import-only response, or a result assembled from only the pages that arrived. Keep `200` with empty rows for a complete empty result or a successfully resolved unmatched staff user. Report views should show the error and avoid offering an export for the failed selection; Sales Tier currently labels request failures as missing imports.

**Remaining release inputs:** Rate owner confirmation of the staging URL, tenant, coverage from August 2026, ID/code mapping, supported endpoints and access; a dated reference export or approved sample with exact filters; CRM owner approval of the date boundary and outage behavior; and production secret setup and report sign-off. The upstream review does not establish production parity.

## 6. Implementation and deployment

The CRM now calls dedicated Operation Backend endpoints under `/v1/crm-reports/`. These reads return complete aggregates or directories in one response, without the raw booking API's pagination. The browser continues to call `/api/reports/agent-performance-monthly`, `/api/reports/agent-performance-weekly`, and `/api/reports/agent-sales-7m`. The CRM database supplies imported history, program labels, and monthly ownership.

1. Deploy the Rate API change and migration `771_crm_report_service_keys.sql` to staging. A Rate admin issues a key with `POST /v1/service-keys`, body `{"service":"crm-reports","name":"Sales CRM staging"}`. The response provides `key` once. This key can only read the CRM reports namespace.
2. In the staging **CRM server** environment, set `RATE_API_BASE_URL` to the staging Rate origin and `RATE_API_KEY` to the issued key. Leave the CRM `DATABASE_URL` set to the CRM database. Keep key values out of browser variables, documentation, and logs.
3. Reconcile staging according to section 4. Day/Week uses the inclusive Bangkok calendar day of `created_at` when `booking_date` is absent; a saved legacy export may differ at the timestamp boundary described above. Staff with conflicting email/code matches receive no rows until the mapping is corrected. API failures surface as errors rather than zero or partial sales.
4. After sign-off, deploy the Rate API change to production and issue a separate `Sales CRM production` key. Set the CRM server secrets in the confirmed Railway environment, then deploy the CRM and verify the three browser reports. Other CRM features still use `RATE_DATABASE_URL` where applicable; their cutover is outside this report migration.

## 7. Reports overview

The five booking-based widgets above Agent Performance read `/api/reports/ops-overview`, which calls `/v1/crm-reports/overview` using the same server credential. This replaces the Reports page's legacy agent volume, product volume, sales volume, win rate, and monthly calls. The overview keeps the booking-date filter, current sales assignments, top-100 agent and top-10 route limits, and raw trip-subtotal product revenue. Missing booking dates use the Bangkok creation day, including the entire end date.

The page shows a five-second Ops connection toast when opened. An unavailable overview has an error instead of zero sales or CRM pipeline estimates. The separate Dashboard page, agent sync, and B2B report still use the legacy database.
