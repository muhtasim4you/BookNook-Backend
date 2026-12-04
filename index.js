import express from "express";
import "dotenv/config";
import { MongoClient } from "mongodb";

const client = new MongoClient(process.env.MONGODB_URI);
const app = express();

const port = 8000;

app.get("/", (req, res) => {
    res.send("Welcome to BookNook!");
});

app.listen(port, () => {
    console.log(`Example app listening on port ${port}`);
});
export async function connectToMongoDB() {
    try {
        await client.connect();
        console.log("You successfully connected to MongoDB!");
        return client;
    } catch (err) {
        console.dir(err);
    }
}

connectToMongoDB();
