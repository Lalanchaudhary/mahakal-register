This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Authentication and production secrets

Set `APP_ACCESS_TOKEN` to a randomly generated secret of at least 32 characters before deploying. It protects every application page and database API. A successful sign-in creates an eight-hour, signed, `HttpOnly`, `SameSite=Strict` session cookie; production cookies use `Secure`. The token and MongoDB URI are server-only. Never add a `NEXT_PUBLIC_` prefix.

The current access key is a **shared administrator credential**. It provides one admin role, not named accounts, per-user permissions, MFA, or individual audit identity. For deployments that need those controls, connect an identity provider and replace the shared-key login before inviting multiple operators. Configure edge or reverse-proxy rate limiting on `/api/auth/login` and serve the app only over HTTPS.

Use an Atlas database user with only the required database permissions, enable TLS, restrict the Atlas network access list to the application, and store all secrets in the host's secret manager. Back up the database before deployment.

## Report history verification

Report verification is protected by a server-only `REPORT_VERIFIER_TOKEN`. Copy the placeholder settings from `.env.example` into the server environment (or `.env.local`) and replace the token with a random secret of at least 32 characters. Set `REPORT_VERIFIER_NAME` to the label that should appear in verification history. Do not prefix either variable with `NEXT_PUBLIC_`.

The verifier token is sent only in the verification request's authorization header and is not saved to the database or browser storage. Keep it separate from `APP_ACCESS_TOKEN`; it adds an additional check for report verification and uses the configured audit label.

## Deployment checklist

1. Set `MONGODB_URI`, `APP_ACCESS_TOKEN`, `REPORT_VERIFIER_TOKEN`, and `REPORT_VERIFIER_NAME` in the deployment secret manager.
2. Use an Atlas TLS connection string and restrict the cluster network access list and database user's permissions.
3. Deploy behind HTTPS, configure login rate limiting at the host or reverse proxy, and rotate both access tokens if an operator leaves.
4. Run `npm ci`, `npm test`, `npx tsc --noEmit`, `npm run lint`, and `npm run build` in the deployment pipeline.
5. Confirm sign-in, report draft/finalize/verify flows, image OCR, and Atlas backups in the deployed environment.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
