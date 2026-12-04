# BookNook API

Express and MongoDB API for the [BookNook frontend](https://github.com/muhtasim4you/BookNook).

## Run locally

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`.
3. Set `MONGODB_URI` to the MongoDB connection string used by the frontend's `DATABASE_URI`.
4. Set `BETTER_AUTH_SECRET` to the same secret used by the frontend's Better Auth configuration.
5. In the frontend `.env.local`, set `NEXT_PUBLIC_API_URL=http://localhost:5000`.
6. Start the API with `npm run dev` and the frontend with `npm run dev` in its repository.

The API uses the `book-nook` database. `PORT` defaults to `5000`; `FRONTEND_ORIGINS` is a comma-separated allowlist for credentialed CORS requests.

## Routes

- `GET /books` and `GET /books/:id`
- `POST /books`, `PATCH /books/:id`, and `DELETE /books/:id`
- `GET /borrows`, `POST /borrows`, and `DELETE /borrows/:id`

Book browsing is public. Book changes and borrow operations require a valid Better Auth session; the API takes the signed-in user's name and email from that session rather than trusting client-supplied identity fields. Borrowing and returning update book availability in MongoDB transactions, so the database must support transactions (for example, MongoDB Atlas or a replica set).

For local development, the frontend and API share `localhost`, allowing the browser to send the Better Auth session cookie to the API. In production, credentialed CORS alone cannot forward a cookie scoped to the frontend's domain to an API on an unrelated domain; use a same-origin frontend proxy or a shared custom-domain cookie setup.
