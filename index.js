import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { MongoClient, ObjectId } from "mongodb";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
dotenv.config();

const app = express();

// Server configuration
const PORT = process.env.PORT ?? 8081;
const HOST = process.env.HOST ?? "0.0.0.0";

// Middleware
app.use(cors());
app.use(express.json());

// MongoDB configuration
const MONGO_URI = process.env.MONGO_URI;
const DBNAME = process.env.DBNAME;
const COLLECTION = process.env.COLLECTION;
const client = new MongoClient(MONGO_URI);
const db = client.db(DBNAME);

// ======== IN-MEMORY USER STORE ========
const fakeUsersDb = {};

// ======== HELPER FUNCTIONS ========
function getUserByEmail(email) {
    return fakeUsersDb[email] || null;
}

function saveUserToDb(email, hashedPassword) {
    fakeUsersDb[email] = { email, hashedPassword };
}

// ======== CONFIG FOR JWT ========
const SECRET_KEY = process.env.SECRET_KEY || "SUPER_SECRET_KEY_CHANGE_ME";
const ACCESS_TOKEN_EXPIRE_MINUTES = 30;

// ======== JWT AUTH MIDDLEWARE ========
function authenticateToken(req, res, next) {
    const authHeader = req.headers["authorization"];
    if (!authHeader) {
        return res.status(401).json({ detail: "Missing Authorization header" });
    }
    const [scheme, token] = authHeader.split(" ");
    if (scheme !== "Bearer" || !token) {
        return res.status(401).json({ detail: "Invalid Authorization header" });
    }
    jwt.verify(token, SECRET_KEY, (err, payload) => {
        if (err) {
            if (err.name === "TokenExpiredError") {
                return res.status(401).json({ detail: "Token expired" });
            }
            return res.status(401).json({ detail: "Invalid token" });
        }
        const email = payload.sub;
        if (!email) {
            return res.status(401).json({ detail: "Invalid token payload" });
        }
        const user = getUserByEmail(email);
        if (!user) {
            return res.status(401).json({ detail: "User not found" });
        }
        req.userEmail = email;
        next();
    });
}

// ======== ROUTES ========

// Root endpoint for testing
app.get("/", (req, res) => {
    res.json({ message: "Contact API is running!" });
});

app.get("/hello", (req, res) => {
    res.json({ message: "Hello from NodeJS/Express" });
});

// ======== SIGNUP ========
app.post("/signup", async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ detail: "email and password are required" });
        }
        if (fakeUsersDb[email]) {
            console.log(`User ${email} already exists`);
            return res.status(400).json({ detail: "User already exists" });
        }
        console.log("New user:", email);
        const hashedPw = await bcrypt.hash(password, 10);
        saveUserToDb(email, hashedPw);
        return res.json({ msg: "signup ok" });
    } catch (err) {
        console.error("Error in /signup:", err);
        return res.status(500).json({ detail: "Internal server error" });
    }
});

// ======== LOGIN ========
app.post("/login", async (req, res) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return res.status(400).json({ detail: "email and password are required" });
        }
        const dbUser = getUserByEmail(email);
        if (!dbUser) {
            return res.status(401).json({ detail: "Invalid credentials" });
        }
        const validPassword = await bcrypt.compare(password, dbUser.hashedPassword);
        if (!validPassword) {
            return res.status(401).json({ detail: "Invalid credentials" });
        }
        const token = jwt.sign(
            { sub: dbUser.email },
            SECRET_KEY,
            { expiresIn: `${ACCESS_TOKEN_EXPIRE_MINUTES}m` }
        );
        console.log("Token created for:", email);
        return res.json({ token });
    } catch (err) {
        console.error("Error in /login:", err);
        return res.status(500).json({ detail: "Internal server error" });
    }
});

// ======== PROTECTED ROUTE ========
app.get("/protected", authenticateToken, (req, res) => {
    return res.json({ msg: `Hello ${req.userEmail}, this is protected data!` });
});

// ======== GET ALL CONTACTS ========
app.get("/contacts", async (req, res) => {
    try {
        await client.connect();
        console.log("Node connected successfully to GET MongoDB");
        const query = {};
        const results = await db
            .collection(COLLECTION)
            .find(query)
            .limit(100)
            .toArray();
        console.log(`Found ${results.length} contacts`);
        res.status(200).json(results);
    } catch (error) {
        console.error("Error in GET /contacts:", error);
        res.status(500).json({ message: "Failed to retrieve contacts: " + error.message });
    } finally {
        await client.close();
    }
});

// ======== GET ONE CONTACT BY NAME ========
app.get("/contacts/:name", async (req, res) => {
    try {
        const contactName = req.params.name;
        await client.connect();
        console.log("Searching for contact:", contactName);
        
        const contact = await db.collection(COLLECTION).findOne({
            contact_name: contactName
        });
        
        if (!contact) {
            return res.status(404).json({ message: `Contact '${contactName}' not found` });
        }
        
        res.status(200).json(contact);
    } catch (error) {
        console.error("Error in GET /contacts/:name:", error);
        res.status(500).json({ message: "Failed to retrieve contact: " + error.message });
    } finally {
        await client.close();
    }
});

// ======== POST ADD NEW CONTACT (PROTECTED) ========
app.post("/contacts", authenticateToken, async (req, res) => {
    try {
        console.log("User adding contact:", req.userEmail);
        
        if (!req.body || Object.keys(req.body).length === 0) {
            return res.status(400).send({ message: 'Bad request: No data provided.' });
        }
        
        const { contact_name, phone_number, message, image_url } = req.body;
        
        await client.connect();
        console.log("Node connected successfully to POST MongoDB");
        
        const contactsCollection = db.collection(COLLECTION);
        
        const existingContact = await contactsCollection.findOne({
            contact_name: contact_name,
        });
        
        if (existingContact) {
            return res.status(409).json({
                message: `Contact with name ${contact_name} already exists.`,
            });
        }
        
        const newDocument = {
            contact_name,
            phone_number,
            message,
            image_url,
        };
        
        console.log("Inserting:", newDocument);
        const result = await contactsCollection.insertOne(newDocument);
        console.log("Document inserted:", result);
        
        res.status(201).json({ message: "New contact added successfully" });
    } catch (error) {
        console.error("Error in POST /contacts:", error);
        res.status(500).json({ message: "Failed to add contact: " + error.message });
    } finally {
        await client.close();
    }
});

// ======== PUT UPDATE CONTACT ========
app.put("/contacts/:name", async (req, res) => {
    try {
        const originalName = req.params.name;
        const { contact_name, phone_number, message, image_url } = req.body;
        
        await client.connect();
        console.log("Updating contact:", originalName);
        
        const updateFields = {};
        if (contact_name) updateFields.contact_name = contact_name;
        if (phone_number) updateFields.phone_number = phone_number;
        if (message) updateFields.message = message;
        if (image_url) updateFields.image_url = image_url;
        
        if (Object.keys(updateFields).length === 0) {
            return res.status(400).json({ message: "No fields to update" });
        }
        
        const result = await db.collection(COLLECTION).updateOne(
            { contact_name: originalName },
            { $set: updateFields }
        );
        
        if (result.matchedCount === 0) {
            return res.status(404).json({ message: `Contact '${originalName}' not found` });
        }
        
        res.status(200).json({ message: `Contact '${originalName}' updated successfully` });
    } catch (error) {
        console.error("Error in PUT /contacts/:name:", error);
        res.status(500).json({ message: "Failed to update contact: " + error.message });
    } finally {
        await client.close();
    }
});

// ======== DELETE CONTACT ========
app.delete("/contacts/:name", async (req, res) => {
    try {
        const contactName = req.params.name;
        
        await client.connect();
        console.log("Deleting contact:", contactName);
        
        const result = await db.collection(COLLECTION).deleteOne({
            contact_name: contactName
        });
        
        if (result.deletedCount === 0) {
            return res.status(404).json({ message: `Contact '${contactName}' not found` });
        }
        
        res.status(200).json({ message: `Contact '${contactName}' deleted successfully` });
    } catch (error) {
        console.error("Error in DELETE /contacts/:name:", error);
        res.status(500).json({ message: "Failed to delete contact: " + error.message });
    } finally {
        await client.close();
    }
});

// ======== START SERVER ========
app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
});