# ohm-coastline-marks

Shared done / ignored marks of the coastline issues (Cloudflare Worker + D1). The editor uses it when `VITE_MARKS_URL` is set.

Deploy by hand, only when `src/` or `schema.sql` change:

```bash
cd worker
npm install
npx wrangler login
npm run db:remote     # creates the table if it is missing
npx wrangler deploy
```

Local test: `npm run db:local && npm run dev`, then `VITE_MARKS_URL=http://127.0.0.1:8787` in the editor `.env`.
