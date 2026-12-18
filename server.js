
const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const { createClient } = require("@supabase/supabase-js");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const cors = require("cors");
require("dotenv").config();

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// =====================================
// PATH CONFIGURATION
// =====================================

const PUBLIC_DIR = path.join(__dirname, "public");
const ASSETS_DIR = path.join(PUBLIC_DIR, "assets");
const LOGO_PATH = path.join(ASSETS_DIR, "qrvexa-logo-transparent.png");

// =====================================
// GEMINI AI
// =====================================

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
});

// =====================================
// SUPABASE
// =====================================

const supabase = createClient(
    process.env.SUPABASE_URL,
    process.env.SUPABASE_PUBLISHABLE_KEY,
    {
        auth: {
            persistSession: false,
            autoRefreshToken: false
        }
    }
);

// =====================================
// MIDDLEWARE
// =====================================

app.use(cors());
app.use(express.json({ limit: "1mb" }));

// =====================================
// STATIC FILES
// =====================================

app.get("/assets/qrvexa-logo-transparent.png", (req, res) => {
    if (!fs.existsSync(LOGO_PATH)) {
        return res.status(404).send("Logo file not found");
    }

    res.sendFile(LOGO_PATH);
});

app.use("/assets", express.static(ASSETS_DIR, {
    fallthrough: true,
    index: false
}));

app.use(express.static(PUBLIC_DIR, {
    fallthrough: true
}));

app.get("/test-logo", (req, res) => {
    if (!fs.existsSync(LOGO_PATH)) {
        return res.status(404).send("Logo file not found");
    }

    res.sendFile(LOGO_PATH);
});

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

// =====================================
// AUTHENTICATION
// =====================================

async function authenticate(req, res) {
    const authHeader = req.headers.authorization || "";

    if (!authHeader.startsWith("Bearer ")) {
        res.status(401).json({
            error: "Authentication required"
        });
        return null;
    }

    const accessToken = authHeader.slice(7);

    try {
        const { data, error } =
            await supabase.auth.getUser(accessToken);

        if (error || !data.user) {
            res.status(401).json({
                error: "Invalid or expired login session"
            });
            return null;
        }

        const userSupabase = createClient(
            process.env.SUPABASE_URL,
            process.env.SUPABASE_PUBLISHABLE_KEY,
            {
                global: {
                    headers: {
                        Authorization: `Bearer ${accessToken}`
                    }
                },
                auth: {
                    persistSession: false,
                    autoRefreshToken: false
                }
            }
        );

        return {
            user: data.user,
            db: userSupabase
        };

    } catch (error) {
        console.error("Authentication error:", error.message);

        res.status(401).json({
            error: "Authentication failed"
        });

        return null;
    }
}

// =====================================
// SUPABASE CONFIG
// =====================================

app.get("/api/config", (req, res) => {
    if (
        !process.env.SUPABASE_URL ||
        !process.env.SUPABASE_PUBLISHABLE_KEY
    ) {
        return res.status(500).json({
            error: "Supabase configuration missing"
        });
    }

    res.json({
        supabaseUrl: process.env.SUPABASE_URL,
        supabasePublishableKey:
            process.env.SUPABASE_PUBLISHABLE_KEY
    });
});

// =====================================
// WALLET: BALANCE
// =====================================

app.get("/api/credits", async (req, res) => {
    const auth = await authenticate(req, res);
    if (!auth) return;

    try {
        const { data, error } = await auth.db
            .from("qrvexa_profiles")
            .select("credits")
            .eq("id", auth.user.id)
            .maybeSingle();

        if (error) throw error;

        if (!data) {
            return res.status(404).json({
                error: "User profile not found"
            });
        }

        res.json({
            balance: Number(data.credits) || 0
        });

    } catch (error) {
        console.error("Credit balance error:", error.message);

        res.status(500).json({
            error: "Could not load credit balance"
        });
    }
});

// =====================================
// WALLET: TRANSACTION HISTORY
// =====================================

app.get("/api/credits/transactions", async (req, res) => {
    const auth = await authenticate(req, res);
    if (!auth) return;

    try {
        const requestedLimit = Number.parseInt(req.query.limit, 10);

        const limit = Number.isFinite(requestedLimit)
            ? Math.min(Math.max(requestedLimit, 1), 50)
            : 50;

        const { data, error } = await auth.db
            .from("qrvexa_credit_transactions")
            .select(
                "id, amount, type, description, balance_after, reward_date, created_at"
            )
            .eq("user_id", auth.user.id)
            .order("created_at", { ascending: false })
            .limit(limit);

        if (error) throw error;

        res.json({
            transactions: data || []
        });

    } catch (error) {
        console.error("Credit history error:", error.message);

        res.status(500).json({
            error: "Could not load credit history"
        });
    }
});

// =====================================
// LEGACY WALLET ENDPOINT
// =====================================

app.get("/api/wallet", async (req, res) => {
    const auth = await authenticate(req, res);
    if (!auth) return;

    try {
        const [
            { data: profile, error: profileError },
            { data: transactions, error: txError }
        ] = await Promise.all([
            auth.db
                .from("qrvexa_profiles")
                .select("credits")
                .eq("id", auth.user.id)
                .maybeSingle(),

            auth.db
                .from("qrvexa_credit_transactions")
                .select(
                    "id, amount, type, description, balance_after, reward_date, created_at"
                )
                .eq("user_id", auth.user.id)
                .order("created_at", { ascending: false })
                .limit(50)
        ]);

        if (profileError) throw profileError;
        if (txError) throw txError;

        if (!profile) {
            return res.status(404).json({
                error: "User profile not found"
            });
        }

        res.json({
            balance: Number(profile.credits) || 0,
            transactions: transactions || []
        });

    } catch (error) {
        console.error("Wallet load error:", error.message);

        res.status(500).json({
            error: "Could not load wallet"
        });
    }
});

// =====================================
// DAILY LOGIN REWARD (+30)
// =====================================

async function claimDailyReward(req, res) {
    const auth = await authenticate(req, res);
    if (!auth) return;

    try {
        const today = new Date().toLocaleDateString(
            "en-CA",
            { timeZone: "Asia/Kolkata" }
        );

        const { data: beforeRows, error: beforeError } =
            await auth.db
                .from("qrvexa_credit_transactions")
                .select("id")
                .eq("user_id", auth.user.id)
                .eq("type", "daily_login")
                .eq("reward_date", today)
                .limit(1);

        if (beforeError) throw beforeError;

        const { data, error } = await auth.db.rpc(
            "qrvexa_claim_daily_login"
        );

        if (error) throw error;

        res.json({
            balance: Number(data) || 0,
            claimed: !beforeRows || beforeRows.length === 0,
            alreadyClaimed: !!beforeRows && beforeRows.length > 0
        });

    } catch (error) {
        console.error("Daily reward error:", error.message);

        res.status(500).json({
            error: "Could not claim daily reward"
        });
    }
}

app.post("/api/credits/daily", claimDailyReward);
app.post("/api/rewards/daily", claimDailyReward);

// =====================================
// CONVERSATIONS
// =====================================

app.get("/api/conversations", async (req, res) => {
    const auth = await authenticate(req, res);
    if (!auth) return;

    try {
        const { data, error } = await auth.db
            .from("qrvexa_conversations")
            .select("id, title, created_at, updated_at")
            .eq("user_id", auth.user.id)
            .order("updated_at", { ascending: false });

        if (error) throw error;

        res.json({
            conversations: data || []
        });

    } catch (error) {
        console.error("Conversation load error:", error.message);

        res.status(500).json({
            error: "Could not load conversations"
        });
    }
});

// =====================================
// CONVERSATION MESSAGES
// =====================================

app.get("/api/conversations/:id/messages", async (req, res) => {
    const auth = await authenticate(req, res);
    if (!auth) return;

    try {
        const { data, error } = await auth.db
            .from("qrvexa_messages")
            .select("id, role, content, created_at")
            .eq("conversation_id", req.params.id)
            .eq("user_id", auth.user.id)
            .order("created_at", { ascending: true });

        if (error) throw error;

        res.json({
            messages: data || []
        });

    } catch (error) {
        console.error("Message load error:", error.message);

        res.status(500).json({
            error: "Could not load messages"
        });
    }
});

// =====================================
// SHARED AI REQUEST HANDLER
// =====================================

async function runAiRequest(req, res, chargeCredits) {
    const auth = await authenticate(req, res);
    if (!auth) return;

    const {
        message,
        conversationId,
        newConversation
    } = req.body || {};

    if (
        typeof message !== "string" ||
        !message.trim()
    ) {
        return res.status(400).json({
            error: "Message required"
        });
    }

    if (message.length > 20000) {
        return res.status(400).json({
            error: "Message is too long"
        });
    }

    const db = auth.db;
    const userId = auth.user.id;
    const cleanMessage = message.trim();

    let chargedTransactionId = null;
    let conversation = null;
    let userMessageSaved = false;
    let streamStarted = false;

    try {
        // Find existing conversation
        if (conversationId) {
            const { data, error } = await db
                .from("qrvexa_conversations")
                .select("id, title")
                .eq("id", conversationId)
                .eq("user_id", userId)
                .maybeSingle();

            if (error) throw error;

            if (!data) {
                return res.status(404).json({
                    error: "Conversation not found"
                });
            }

            conversation = data;
        }

        // Find latest conversation
        if (!conversation && !newConversation) {
            const { data, error } = await db
                .from("qrvexa_conversations")
                .select("id, title")
                .eq("user_id", userId)
                .order("updated_at", { ascending: false })
                .limit(1)
                .maybeSingle();

            if (error) throw error;

            conversation = data;
        }

        // Create conversation
        if (!conversation) {
            const { data, error } = await db
                .from("qrvexa_conversations")
                .insert({
                    user_id: userId,
                    title: cleanMessage.slice(0, 60)
                })
                .select("id, title")
                .single();

            if (error) throw error;

            conversation = data;
        }

        // Charge exactly 2 credits for AI Chat
        let spend = null;

        if (chargeCredits) {
            const requestId = req.body.requestId;

            if (
                typeof requestId !== "string" ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
            ) {
                return res.status(400).json({
                    error: "A valid requestId is required. Refresh the page and try again."
                });
            }

            const { data, error } = await db.rpc(
                "qrvexa_spend_credits_v2",
                {
                    p_amount: 2,
                    p_request_id: requestId
                }
            );

            if (error) throw error;

            spend = Array.isArray(data) ? data[0] : data;

            if (
                !spend ||
                typeof spend.balance !== "number" ||
                !spend.transaction_id
            ) {
                throw new Error(
                    "Unexpected credit spend response from Supabase"
                );
            }

            if (spend.already_processed) {
                return res.status(409).json({
                    error: "This request was already processed. Send a new message."
                });
            }

            chargedTransactionId = spend.transaction_id;
        }

        // Load conversation history
        const { data: savedMessages, error: historyError } =
            await db
                .from("qrvexa_messages")
                .select("role, content")
                .eq("conversation_id", conversation.id)
                .eq("user_id", userId)
                .order("created_at", { ascending: true });

        if (historyError) throw historyError;

        const contents = (savedMessages || []).map(item => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.content }]
        }));

        contents.push({
            role: "user",
            parts: [{ text: cleanMessage }]
        });

        // Save user message
        const { error: userSaveError } = await db
            .from("qrvexa_messages")
            .insert({
                conversation_id: conversation.id,
                user_id: userId,
                role: "user",
                content: cleanMessage
            });

        if (userSaveError) throw userSaveError;

        userMessageSaved = true;

        await db
            .from("qrvexa_conversations")
            .update({
                updated_at: new Date().toISOString()
            })
            .eq("id", conversation.id)
            .eq("user_id", userId);

        // Start SSE stream
        res.setHeader(
            "Content-Type",
            "text/event-stream; charset=utf-8"
        );

        res.setHeader(
            "Cache-Control",
            "no-cache, no-transform"
        );

        res.setHeader(
            "Connection",
            "keep-alive"
        );

        res.setHeader(
            "X-Accel-Buffering",
            "no"
        );

        res.setHeader(
            "X-QRVEXA-Conversation-ID",
            conversation.id
        );

        if (chargeCredits && spend) {
            res.setHeader(
                "X-QRVEXA-Credits-Charged",
                "2"
            );

            res.setHeader(
                "X-QRVEXA-Credits-Balance",
                String(spend.balance)
            );
        }

        res.flushHeaders();
        streamStarted = true;

        let fullReply = "";

        // Gemini streaming
        try {
            const response = await ai.models.generateContentStream({
                model: "gemini-3.5-flash-lite",
                contents
            });

            for await (const chunk of response) {
                if (res.destroyed) return;

                const chunkText = chunk.text || "";

                if (chunkText) {
                    fullReply += chunkText;

                    res.write(
                        `data: ${JSON.stringify({
                            text: chunkText
                        })}\n\n`
                    );
                }
            }

            if (!fullReply.trim()) {
                throw new Error("AI returned an empty response");
            }

        } catch (aiError) {
            console.error(
                "Gemini generation error:",
                aiError.message
            );

            // Refund credits on AI failure
            if (chargedTransactionId) {
                const { error: refundError } = await db.rpc(
                    "qrvexa_refund_chat_credits",
                    {
                        p_transaction_id: chargedTransactionId
                    }
                );

                if (refundError) {
                    console.error(
                        "Credit refund failed:",
                        refundError.message
                    );
                }

                chargedTransactionId = null;
            }

            // Remove unanswered user message from history
            if (userMessageSaved) {
                const { error: deleteError } = await db
                    .from("qrvexa_messages")
                    .delete()
                    .eq("conversation_id", conversation.id)
                    .eq("user_id", userId)
                    .eq("role", "user")
                    .eq("content", cleanMessage);

                if (deleteError) {
                    console.error(
                        "Failed to remove unanswered message:",
                        deleteError.message
                    );
                }
            }

            if (!res.destroyed) {
                res.write(
                    `data: ${JSON.stringify({
                        error: "AI request failed. Your 2 credits have been refunded if the refund succeeded."
                    })}\n\n`
                );

                res.write("data: [DONE]\n\n");
                res.end();
            }

            return;
        }

        // Save assistant response
        const { error: assistantSaveError } = await db
            .from("qrvexa_messages")
            .insert({
                conversation_id: conversation.id,
                user_id: userId,
                role: "assistant",
                content: fullReply
            });

        if (assistantSaveError) {
            console.error(
                "Assistant save error:",
                assistantSaveError.message
            );
        }

        await db
            .from("qrvexa_conversations")
            .update({
                updated_at: new Date().toISOString()
            })
            .eq("id", conversation.id)
            .eq("user_id", userId);

        if (!res.destroyed) {
            res.write("data: [DONE]\n\n");
            res.end();
        }

    } catch (error) {
        console.error("AI request error:", error.message);

        // Refund if a failure occurs after charging
        if (chargedTransactionId) {
            const { error: refundError } = await db.rpc(
                "qrvexa_refund_chat_credits",
                {
                    p_transaction_id: chargedTransactionId
                }
            );

            if (refundError) {
                console.error(
                    "Credit refund failed:",
                    refundError.message
                );
            }
        }

        if (res.headersSent || streamStarted) {
            if (!res.destroyed) {
                res.write(
                    `data: ${JSON.stringify({
                        error: "Chat request failed"
                    })}\n\n`
                );

                res.end();
            }

            return;
        }

        if (
            /insufficient|not enough credits/i.test(
                error.message || ""
            )
        ) {
            return res.status(402).json({
                error: "Not enough credits. You need 2 credits to send a chat message."
            });
        }

        res.status(500).json({
            error: "AI request failed"
        });
    }
}

// =====================================
// AI CHAT: 2 CREDITS
// =====================================

app.post("/api/chat", (req, res) => {
    runAiRequest(req, res, true);
});

// =====================================
// AI TOOLS: FREE
// =====================================

app.post("/api/tools", (req, res) => {
    runAiRequest(req, res, false);
});

// =====================================
// 404 HANDLER
// =====================================

app.use((req, res) => {
    res.status(404).send("QRVEXA: Route not found");
});

// =====================================
// ERROR HANDLER
// =====================================

app.use((err, req, res, next) => {
    console.error("Server error:", err);

    if (res.headersSent) {
        return next(err);
    }

    res.status(500).json({
        error: "Internal server error"
    });
});

// =====================================
// START SERVER
// =====================================

console.log("--------------------------------");
console.log("QRVEXA SERVER DIAGNOSTICS");
console.log("PID:", process.pid);
console.log("Project:", __dirname);
console.log("Public:", PUBLIC_DIR);
console.log("Assets:", ASSETS_DIR);
console.log("Logo exists:", fs.existsSync(LOGO_PATH));
console.log("--------------------------------");

const server = app.listen(PORT, "0.0.0.0", () => {
    console.log("--------------------------------");
    console.log("QRVEXA SERVER STARTED");
    console.log("PID:", process.pid);
    console.log(`URL: http://localhost:${PORT}`);
    console.log("Logo exists:", fs.existsSync(LOGO_PATH));
    console.log("--------------------------------");
});

server.on("error", error => {
    console.error("Server startup error:", error);
});
