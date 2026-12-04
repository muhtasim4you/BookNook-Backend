import { ObjectId } from "mongodb";

const categories = new Set(["Fiction", "Science", "History", "Kids", "Others"]);

export class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export function parseObjectId(value, label) {
    if (typeof value !== "string" || !ObjectId.isValid(value)) {
        throw new HttpError(400, `Invalid ${label} ID.`);
    }
    return new ObjectId(value);
}

export function normalizeBook(body, { partial = false } = {}) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new HttpError(400, "A book object is required.");
    }

    const data = {};
    for (const [field, maxLength] of Object.entries({
        title: 120,
        author: 100,
        category: 30,
        image: 2048,
        description: 1200,
    })) {
        if (partial && !Object.hasOwn(body, field)) {
            continue;
        }
        const value = body[field];
        if (field === "image" && value === undefined && !partial) {
            data.image = "";
            continue;
        }
        if (typeof value !== "string" || value.trim().length > maxLength || (!partial && field !== "image" && !value.trim())) {
            throw new HttpError(400, `${field} must be a non-empty string of at most ${maxLength} characters.`);
        }
        data[field] = value.trim();
    }

    if (Object.hasOwn(body, "totalCopies") || !partial) {
        if (!Number.isInteger(body.totalCopies) || body.totalCopies < 0) {
            throw new HttpError(400, "totalCopies must be a non-negative integer.");
        }
        data.totalCopies = body.totalCopies;
    }
    if (data.category && !categories.has(data.category)) {
        throw new HttpError(400, "Choose a valid book category.");
    }
    if (data.image) {
        let imageUrl;
        try {
            imageUrl = new URL(data.image);
        } catch {
            throw new HttpError(400, "image must be a valid HTTP or HTTPS URL.");
        }
        if (!["http:", "https:"].includes(imageUrl.protocol)) {
            throw new HttpError(400, "image must be a valid HTTP or HTTPS URL.");
        }
    }
    return data;
}
