# StarPay

StarPay is a multi-merchant M-Pesa payment platform for Kenyan businesses.

## Phase 1–4 setup

1. Copy `.env.example` to `.env.local`.
2. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
3. Set `VITE_APP_URL` to the canonical deployed URL (e.g. `https://master.starpay-dd2.pages.dev`) so password reset links point to production.
4. Run `npm install`.
4. Apply all migrations in `supabase/migrations/` to the Supabase project.
5. Deploy Supabase Edge Functions:
   ```powershell
   supabase functions deploy configure-payment-account --project-ref vnjodlydeksdgechedai
   supabase functions deploy review-payment-account --project-ref vnjodlydeksdgechedai
   supabase functions deploy initiate-stk-push --project-ref vnjodlydeksdgechedai
   supabase functions deploy daraja-callback --project-ref vnjodlydeksdgechedai
   supabase functions deploy query-stk-status --project-ref vnjodlydeksdgechedai
   ```
6. Set the `PAYMENT_CREDENTIALS_ENCRYPTION_KEY` secret (32-byte base64) in Supabase Edge Function secrets.
7. Set `DARAJA_CALLBACK_URL` in Supabase Edge Function secrets to the public HTTPS endpoint
   `https://vnjodlydeksdgechedai.supabase.co/functions/v1/daraja-callback`. The STK Push flow checks
   that this URL responds to `HEAD` before sending a payment request. Select the Sandbox or Production
   environment on the payment request screen; credentials and provider calls use that environment.
   Sandbox requests are simulated and do not send live prompts to customers; use Production for live payments.
8. Run `npm run dev`.

## Merchant payment experience

The root route opens merchant sign-in for guests and the request-payment screen for signed-in merchants. Merchants can configure independent Buy Goods, PayBill fixed-reference, PayBill customer-reference, and PayBill no-reference methods. Only approved, active configurations are offered for STK Push. Fixed references are resolved server-side; customer references are validated on both client and server. Transaction history retains the selected method, shortcode, reference, and callback details.

## Database migrations

Using the Supabase CLI:
```powershell
supabase db push
```

Before applying migrations in production, review and back up the database.

| Migration | Description |
|-----------|-------------|
| `20261203000000_phase2_auth_and_merchants.sql` | Auth profiles, merchants, merchant_users, roles, RLS, registration/review RPCs |
| `20261203224500_phase3_payment_configuration.sql` | Merchant payment accounts (Daraja), encrypted secrets, audit events, stricter role protections |
| `20261203230000_phase4_transactions_and_support.sql` | Transactions, callbacks, notifications, subscriptions, support tickets, audit events, USSD sessions, rate limits |
| `20261204100000_auto_create_merchant_on_signup.sql` | Auto-create merchant on user signup, backward-compatible `register_merchant` RPC, trigger |
| `20261208100000_idempotent_daraja_callbacks.sql` | Enforce unique callback persistence by Daraja CheckoutRequestID |
| `20261208110000_approval_gated_payment_credential_changes.sql` | Stage merchant credential changes/deletions until administrator approval |
| `20261208120000_separate_buy_goods_till_and_store.sql` | Keep Buy Goods Store and Till numbers separate; stage Till changes for administrator approval |
| `20261220130000_independent_payment_methods.sql` | Preserve legacy account slots while allowing independently approved payment methods and transaction method snapshots |

## Supabase Edge Functions

| Function | JWT verify | Purpose |
|----------|------------|---------|
| `configure-payment-account` | ✅ | Save merchant payment config (encrypts credentials server-side) |
| `review-payment-account` | ✅ | Admin review: approve/reject/disable payment configs |
| `initiate-stk-push` | ✅ | Initiate STK Push request (validates merchant, config, decrypts credentials) |
| `daraja-callback` | ❌ | Public Safaricom callback endpoint (idempotently persists callbacks and updates transactions) |
| `query-stk-status` | ✅ | Query transaction status via Daraja STK Push Query |

## Production BUY_GOODS example (one client → example for others)

The user has production Daraja credentials for a Buy Goods Till. To configure this as an example for other clients:

### Prerequisites
- **Daraja production credentials**: Consumer Key, Consumer Secret, Lipa Na M-Pesa Passkey
- **Approved STK Push permissions** on the Till/PayBill from Safaricom
- **Super-admin account** provisioned (see below)
- **Callback URL** configured in Safaricom portal pointing to: `https://vnjodlydeksdgechedai.supabase.co/functions/v1/daraja-callback`

### Step-by-step configuration

1. **Provision the first SUPER_ADMIN**
   - In Supabase Auth, create a user (e.g., `admin@startechafrica.co.ke`)
   - In SQL editor, run:
     ```sql
     UPDATE public.profiles SET role = 'SUPER_ADMIN' WHERE id = '<auth_user_id>';
     ```
   - Or use the Supabase dashboard to update the `profiles` table.

2. **Register the example merchant**
   - Go to `/register` and complete onboarding:
     - Business name: "Example Shop"
     - Payment type: **Buy Goods Till**
     - All other required fields
   - Wait for email verification (if enabled) and merchant approval.

3. **Admin approves merchant**
   - Login as SUPER_ADMIN, go to `/admin`
   - Find the merchant in "Merchant applications"
   - Click **Approve** → merchant status becomes `APPROVED`

4. **Configure production payment account**
   - Login as the merchant owner, go to `/settings/payment`
   - Select **Environment: Production**
   - Select **Payment account type: Buy Goods Till**
   - Enter the Safaricom **Store number** as `BusinessShortCode` and the **Buy Goods Till number** as `PartyB`.
   - Enter the **Consumer Key**, **Consumer Secret**, **Passkey** (from Safaricom)
   - Click **Submit for verification**
   - Credentials are encrypted with AES-256-GCM and stored server-side
   - For existing approved accounts, Till-only changes can be submitted separately without re-entering credentials; they remain pending until an administrator approves them.

5. **Admin approves payment configuration**
   - Login as SUPER_ADMIN, go to `/admin`
   - Find the payment config in "Payment configurations"
   - Click **Approve** → verification status becomes `APPROVED`

6. **Test STK Push request**
   - Login as the merchant, go to `/dashboard`
   - Click **Request payment** (enabled only when both merchant and payment config are APPROVED)
   - Enter customer phone, amount, description, account reference
   - Review and send
   - Customer receives STK Push prompt on their phone
   - Track status in `/transactions`

### Reusing as example for other clients

Once the example is live:
- Other merchants can register and request their own payment configurations
- The admin flow is identical: approve merchant → approve payment config
- Each merchant's credentials are encrypted and isolated by RLS
- Dashboard shows only their own transactions

## Super-admin provisioning

**Never** use public signup or hardcoded roles. Provision the first SUPER_ADMIN via direct database update:

```sql
-- After creating a Supabase Auth user via email/password
UPDATE public.profiles
SET role = 'SUPER_ADMIN'
WHERE id = '<auth_user_id>';
```

Subsequent admins can be added the same way, or the first SUPER_ADMIN can use the `/admin` UI.

## Authentication behavior

- Registration creates a Supabase Auth user and a PENDING merchant via security-definer RPC.
- The browser never supplies or stores an administrative role.
- Super-admin access is read from `public.profiles.role`.
- Merchant owner/employee access is controlled through `public.merchant_users`.
- Email verification depends on the project's Supabase Auth configuration.

### Email rate limit on registration

Supabase's built-in email service is heavily rate-limited (~3–4 emails/hour), which causes
"email rate limit exceeded" during registration. Since StarPay gates access by admin approval
(not email verification), the recommended fix is to **disable email confirmation**:

1. Supabase Dashboard → **Authentication → Providers → Email**.
2. Turn **Confirm email** OFF (disable "Enable email confirmations").
3. Save.

With confirmation disabled, signup returns a session immediately, no email is sent, and
`register_merchant` saves full details. Alternative: configure a **custom SMTP** provider
(Resend, SendGrid, etc.) under Authentication → SMTP Settings to raise limits.

## Cloudflare API Worker

The `worker/` directory contains the StarPay API health/status Worker. Deploy with:

```powershell
wrangler deploy --config worker/wrangler.toml
```

The Worker serves `GET /health` and `GET /`, permits browser requests from the StarPay website origin, and does not contain payment or authentication endpoints.

## External configuration still required

- Supabase project URL and public anonymous key
- Supabase database migration execution
- Supabase email confirmation settings
- Edge Function CORS allows `https://starpay.startechafrica.co.ke`, `https://starpay-dd2.pages.dev`, and `https://master.starpay-dd2.pages.dev`.
- **Supabase Auth URL Configuration**: add the deployed site URL to **Auth → URL Configuration → Redirect URLs** (and Site URL), e.g. `https://starpay.startechafrica.co.ke/**`, plus `https://master.starpay-dd2.pages.dev/**`, plus `http://localhost:5173/**` for local dev.
- Initial SUPER_ADMIN account provisioning
- Daraja production credentials + approved STK Push permissions
- Callback URL configured in Safaricom portal
- SMS/USSD provider credentials (optional, provider-ready modules built)

## Validation

```powershell
npm test
npm run lint
npm run build
```

## Architecture notes

- **Tenant isolation**: All merchant data is protected by RLS policies using `is_merchant_member()` and `is_merchant_owner()`. Merchants cannot access other merchants' data.
- **Credential encryption**: Daraja Consumer Key/Secret/Passkey are encrypted with AES-256-GCM inside Supabase Edge Functions. The encryption key (`PAYMENT_CREDENTIALS_ENCRYPTION_KEY`) is stored as an Edge Function secret, never in frontend code.
- **STK Push flow**: 
  1. Merchant submits request → `initiate-stk-push` validates ownership + config approval
  2. Decrypts credentials → obtains Daraja OAuth token → submits STK Push
  3. Reserves the transaction using its idempotency key before sending the provider request
  4. Safaricom callback → `daraja-callback` stores the callback idempotently and updates the transaction
  5. `query-stk-status` uses the transaction's saved environment and payment account
- **Transaction statuses**: `INITIATED`, `PENDING`, `SUCCESS`, `FAILED`, `CANCELLED`, `TIMEOUT`, `REVERSED`
- **No PIN handling**: StarPay never receives, stores, or transmits M-Pesa PINs. Customers enter PIN on their own device.