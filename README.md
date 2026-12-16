# Naaptol Checkout

Single-store Shopify COD checkout for an Indian INR store with free delivery. Based on the workflow in [the original checkout](https://github.com/Akash2769/checkout-form). The server and theme block are new implementations. This is a development build. Test with a development shop before selling.

## Installation

1. In the Shopify Dev Dashboard create an app owned by the same organization as the store. This build uses the client credentials grant for your own installed app. It does not implement public distribution or a multi-store OAuth flow.
2. Deploy the Dockerfile behind HTTPS on one always-on instance. Mount a persistent encrypted volume writable by the node user at /data. Set SHOP to the permanent myshopify.com domain, CLIENT_ID and CLIENT_SECRET to the app credentials in your host's secrets manager. Never put secrets in Liquid, Git or browser code. Optional IDLE_MINUTES defaults to 15. Alternatively run npm start with Node 24 and a durable DB_PATH. One database per shop.
3. Replace REPLACE_CLIENT_ID and REPLACE_HOST in shopify.app.toml. Run Shopify CLI from the project root with `shopify app config link` if needed, preserving the supplied proxy, scopes and extension settings. Run `shopify app deploy` and install the app through the Dev Dashboard on the development store. Grant required customer data access and draft order permissions. CLI deployment does not host the server.
4. In a duplicate Online Store 2.0 theme, add the Naaptol COD app block to product information and the cart section where supported. Customize button text and colour. Keep the proxy URL at /apps/naaptol. Disable competing COD buttons on the test theme.
5. Use a test product, enter a valid test mobile number and close the popup. After inactivity plus up to 30 seconds, check Orders → Drafts for Naaptol, COD and Abandoned tags. Partial delivery fields appear in custom attributes. A full delivery address is used when supplied. Review creates a draft immediately so Shopify can price it. The worker marks it abandoned later if unfinished.
6. Reopen the same selection in the same browser within 24 hours. Re-enter the details and review. Confirm the same draft updates, verify the discount, taxes and INR total, then place one test order. Verify payment pending, stock and fulfillment in Shopify. Check the COD tag before connecting fulfillment. This build uses the deprecated paymentPending argument on API 2026-07. Verify it on your shop before launch and migrate before upgrading. It does not select a named payment gateway.

## Validation

Run `npm test` on Node 24. For the simulated storefront run `pip install playwright`, `python -m playwright install chromium` and `python tests/storefront.py`. Neither suite accesses a live store. Also test out-of-stock items, invalid PIN/state, coupon rejection, refresh and simultaneous clicks on an unpublished theme.

## Operating limits

- Checkout identity is per browser and ordered variant selection. Only a random ID and expiry are stored in browser storage. Changing devices or variants can create another draft. Closing before the mobile number is valid, network failures or a blocked proxy can prevent capture. No automatic recovery messages.
- Local incomplete details expire after seven days. Completion clears the local form data. Shopify records persist separately. Configure store privacy disclosures, consent where needed, deletion procedures and uninstall cleanup before enabling collection. Restrict database and backup access.
- If creation has an ambiguous result the server blocks automatic recreation. Inspect sessions with uncertain=1 and reconcile the draft by its NC- tag (first 20 hex characters of SHA-256 of the session ID). Only after checking Shopify, set draft to the matching Shopify draft GID or NULL if absent, and reset uncertain to 0. Monitor logs and validation failures.
- Only use for standard physical items eligible for free India delivery. No shipping-zone checks, subscriptions, bundles, custom line properties, cart clearing, OTP, analytics or full Releasit feature parity. The cart form submits its own quantities. Maximum 20 distinct variants and 20 units each. Check theme variant selection and discount rules. Product pages with personalization need additional integration.
- Proxy signature verification authenticates Shopify forwarding. Public shoppers can still submit bogus orders. Configure trusted ingress IP handling, edge throttling and abuse protection before production. Use one process only. Monitor API errors and reconcile pending orders before retrying outside the form.
