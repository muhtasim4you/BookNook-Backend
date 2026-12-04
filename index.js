import cors from "cors";
import express from "express";
import "dotenv/config";
import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { MongoClient } from "mongodb";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { HttpError, normalizeBook, parseObjectId } from "./validation.js";

const mongoUri = process.env.MONGODB_URI || process.env.DATABASE_URI;
if (!mongoUri) {
    throw new Error("Set MONGODB_URI (or DATABASE_URI) before starting the API.");
}
if (!process.env.BETTER_AUTH_SECRET) {
    throw new Error("Set BETTER_AUTH_SECRET to the same value used by the frontend.");
}

const client = new MongoClient(mongoUri);
const app = express();
const port = Number(process.env.PORT) || 5000;
const allowedOrigins = new Set([
    "http://localhost:3000",
    "https://book-nook-hazel.vercel.app",
    ...(process.env.FRONTEND_ORIGINS || "")
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean),
]);

const corsOptions = {
    origin(origin, callback) {
        callback(null, !origin || allowedOrigins.has(origin));
    },
    credentials: true,
};

const books = () => client.db("book-nook").collection("books");
const borrows = () => client.db("book-nook").collection("borrows");

// Created synchronously so it already exists when a serverless (Vercel) request
// arrives before the connection below has finished.
const auth = betterAuth({
    database: mongodbAdapter(client.db("book-nook"), { client }),
    secret: process.env.BETTER_AUTH_SECRET,
    emailAndPassword: { enabled: true },
    trustedOrigins: [...allowedOrigins],
});

// The frontend and this API run on different domains in production, so the
// session cookie never reaches the API. The frontend sends a Bearer JWT signed
// by its Better Auth JWT plugin instead; it is checked against the frontend's JWKS.
const jwks = createRemoteJWKSet(
    new URL(process.env.AUTH_JWKS_URL || "https://book-nook-hazel.vercel.app/api/auth/jwks"),
);
const jwtIssuer = process.env.AUTH_JWT_ISSUER || "BookNook";
const jwtAudience = process.env.AUTH_JWT_AUDIENCE || "BookNook API";

app.use(cors(corsOptions));
app.use(express.json({ limit: "1mb" }));

app.get("/", (req, res) => {
    res.send("Welcome to BookNook!");
});

app.get("/books", async (req, res, next) => {
    if (req.query.mine === "true") {
        return requireAuth(req, res, next);
    }
    const result = await books().find().sort({ createdAt: -1 }).toArray();
    res.json({ books: result });
}, async (req, res) => {
    const result = await books()
        .find({ userEmail: req.user.email.toLowerCase() })
        .sort({ createdAt: -1 })
        .toArray();
    res.json({ books: result });
});

app.get("/books/:id", async (req, res) => {
    const id = parseObjectId(req.params.id, "book");
    const book = await books().findOne({ _id: id });
    if (!book) {
        throw new HttpError(404, "Book not found.");
    }
    res.json({ book });
});

app.post("/books", requireAuth, async (req, res) => {
    const data = normalizeBook(req.body);
    const book = {
        ...data,
        userName: req.user.name || "",
        userEmail: req.user.email.toLowerCase(),
        createdAt: new Date(),
        updatedAt: new Date(),
    };
    const result = await books().insertOne(book);
    res.status(201).json({ book: { ...book, _id: result.insertedId } });
});

app.patch("/books/:id", requireAuth, async (req, res) => {
    const id = parseObjectId(req.params.id, "book");
    const update = normalizeBook(req.body, { partial: true });
    if (Object.keys(update).length === 0) {
        throw new HttpError(400, "Provide at least one book field to update.");
    }

    update.updatedAt = new Date();
    const result = await books().findOneAndUpdate(
        { _id: id, userEmail: req.user.email.toLowerCase() },
        { $set: update },
        { returnDocument: "after" },
    );
    if (!result) {
        throw new HttpError(404, "Book not found.");
    }
    res.json({ book: result });
});

app.delete("/books/:id", requireAuth, async (req, res) => {
    const id = parseObjectId(req.params.id, "book");
    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            const ownedBook = await books().findOne(
                { _id: id, userEmail: req.user.email.toLowerCase() },
                { session, projection: { _id: 1 } },
            );
            if (!ownedBook) {
                throw new HttpError(404, "Book not found.");
            }
            if (await borrows().countDocuments({ bookId: id }, { session })) {
                throw new HttpError(409, "This book cannot be removed while it is borrowed.");
            }
            await books().deleteOne({ _id: id }, { session });
        });
    } finally {
        await session.endSession();
    }
    res.status(204).end();
});

app.get("/borrows", requireAuth, async (req, res) => {
    const result = await borrows()
        .find({ userEmail: req.user.email.toLowerCase() })
        .sort({ borrowDate: -1 })
        .toArray();
    res.json({ borrows: result });
});

app.post("/borrows", requireAuth, async (req, res) => {
    const bookId = parseObjectId(req.body?.bookId, "book");
    const returnDate = new Date(req.body?.returnDate);
    if (!req.body?.returnDate || Number.isNaN(returnDate.getTime()) || returnDate <= new Date()) {
        throw new HttpError(400, "Choose a valid return date in the future.");
    }

    const session = client.startSession();
    let borrow;
    try {
        await session.withTransaction(async () => {
            const book = await books().findOneAndUpdate(
                { _id: bookId, totalCopies: { $gt: 0 } },
                { $inc: { totalCopies: -1 } },
                { session, returnDocument: "after" },
            );
            if (!book) {
                const exists = await books().findOne({ _id: bookId }, { session, projection: { _id: 1 } });
                throw new HttpError(exists ? 409 : 404, exists ? "No copies are currently available." : "Book not found.");
            }

            borrow = {
                bookId,
                bookTitle: book.title,
                bookImage: book.image || "",
                userEmail: req.user.email.toLowerCase(),
                borrowDate: new Date(),
                returnDate,
            };
            const result = await borrows().insertOne(borrow, { session });
            borrow._id = result.insertedId;
        });
    } finally {
        await session.endSession();
    }
    res.status(201).json({ borrow });
});

app.delete("/borrows/:id", requireAuth, async (req, res) => {
    const id = parseObjectId(req.params.id, "borrow");
    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            const borrow = await borrows().findOneAndDelete(
                { _id: id, userEmail: req.user.email.toLowerCase() },
                { session },
            );
            if (!borrow) {
                throw new HttpError(404, "Borrow record not found.");
            }
            const result = await books().updateOne(
                { _id: borrow.bookId },
                { $inc: { totalCopies: 1 } },
                { session },
            );
            if (result.matchedCount !== 1) {
                throw new HttpError(409, "The book is no longer available to return to the shelf.");
            }
        });
    } finally {
        await session.endSession();
    }
    res.status(204).end();
});

app.use((req, res) => {
    res.status(404).json({ message: "Route not found." });
});

app.use((error, req, res, next) => {
    if (res.headersSent) {
        return next(error);
    }
    if (error.message === "Invalid JSON") {
        return res.status(400).json({ message: "Request body must be valid JSON." });
    }
    if (error instanceof SyntaxError && error.status === 400) {
        return res.status(400).json({ message: "Request body must be valid JSON." });
    }
    if (error.status) {
        return res.status(error.status).json({ message: error.message });
    }
    if (error.message?.includes("CORS")) {
        return res.status(403).json({ message: "This origin is not allowed." });
    }
    console.error(error);
    return res.status(500).json({ message: "An unexpected server error occurred." });
});

async function userFromBearerToken(req) {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
        return null;
    }
    try {
        const { payload } = await jwtVerify(token, jwks, {
            issuer: jwtIssuer,
            audience: jwtAudience,
        });
        if (typeof payload.email !== "string" || !payload.email) {
            return null;
        }
        return { id: payload.sub, email: payload.email, name: payload.name || "" };
    } catch {
        return null;
    }
}

async function requireAuth(req, res, next) {
    try {
        let user = await userFromBearerToken(req);
        if (!user) {
            // Same-site fallback (e.g. localhost:3000 -> localhost:5000 share cookies).
            const session = await auth.api.getSession({ headers: req.headers });
            user = session?.user;
        }
        if (!user?.email) {
            throw new HttpError(401, "Please sign in to use this feature.");
        }
        req.user = user;
        next();
    } catch (error) {
        next(error);
    }
}

async function start() {
    await client.connect();
    app.listen(port, () => {
        console.log(`BookNook API listening on port ${port}`);
    });
}

start().catch(async (error) => {
    console.error("Could not start BookNook API:", error);
    await client.close();
    process.exitCode = 1;
});

export default app;