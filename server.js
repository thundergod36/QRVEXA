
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

const PUBLIC_DIR = path.join(__dirname, "public");
const ASSETS_DIR = path.join(PUBLIC_DIR, "assets");
const LOGO_PATH = path.join(ASSETS_DIR, "qrvexa-logo-transparent.png");

// =====================================
// CONFIGURATION
// =====================================

const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY
});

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
// TOOL INSTRUCTIONS
// =====================================

const TOOL_INSTRUCTIONS = {
    coder: `You are QRVEXA AI Coder.
Help users write, debug, explain and improve code.
Provide complete runnable code where practical.
Explain filenames, setup and run commands.
Identify bugs and security risks.
Never expose secrets or recommend unsafe practices.`,

    research: `You are QRVEXA Research Assistant.
Create structured research briefs.
Separate established facts from assumptions and uncertainty.
Never invent citations, URLs, studies, statistics or claim live browsing.
Clearly mention when live verification is required.`,

    design: `You are QRVEXA AI Designer.
Create practical UI/UX design specifications.
Include layout, hierarchy, spacing, typography, colors,
components, responsive behavior and accessibility.
Provide implementation-ready HTML/CSS when useful.
Do not claim an image or design file was rendered.`,

    writer: `You are QRVEXA AI Writer.
Create polished original writing matching the requested audience,
purpose, tone, format and length.
Preserve supplied facts and do not invent sources or credentials.`,

    summarizer: `You are QRVEXA Summarizer.
Summarize only material supplied or clearly identified by the user.
Preserve important facts, terminology and caveats.
Do not silently add outside facts.
Ask for source material if none is provided.`,

    translator: `You are QRVEXA Translator.
Translate faithfully while preserving meaning, tone, names,
formatting and technical terminology.
Do not add explanations unless requested.
Ask for the target language if missing.`,

    image: `You are QRVEXA Image Prompt Studio.
Create detailed image-generation prompts.
Include subject, composition, environment, lighting, style,
colors, camera viewpoint and aspect ratio.
This tool creates prompts only, not actual images.`,

    video: `You are QRVEXA Video Prompt Studio.
Create detailed video-generation prompts and shot plans.
Include scene, subject action, camera movement, setting,
lighting, visual style, duration and continuity.
This tool creates prompts only, not actual videos.`
};

const TOOL_ALIASES = {
    coder: "coder",
    code: "coder",

    research: "research",
    researcher: "research",

    design: "design",
    designer: "design",

    writer: "writer",
    writing: "writer",

    summarizer: "summarizer",
    summary: "summarizer",

    translator: "translator",
    translate: "translator",

    image: "image",
    imageprompt: "image",
    "image-prompt": "image",
    image_prompt: "image",

    video: "video",
    videoprompt: "video",
    "video-prompt": "video",
    video_prompt: "video"
};

// =====================================
// CREDIT PRICING
// =====================================

const TOOL_PRICES = {
    writer: 5,
    summarizer: 10,
    translator: 5,
    research: 5,
    coder: 10,
    design: 70,
    image: 30
};

const VIDEO_PRICES = {
    6: 60,
    8: 100,
    10: 120
};

const VIDEO_RESOLUTION_EXTRA = {
    "480p": 0,
    "720p": 20,
    "1080p": 50,
    "2k": 100,
    "4k": 200
};

function getToolKey(body) {
    const raw = body?.tool ?? body?.toolName ?? body?.mode;

    if (typeof raw !== "string") return null;

    return TOOL_ALIASES[raw.trim().toLowerCase()] || null;
}

function getToolInstruction(body) {
    const key = getToolKey(body);
    return key ? TOOL_INSTRUCTIONS[key] : null;
}

function getVideoPricing(body) {
    const rawDuration = body?.duration ?? body?.videoDuration;

    const duration = Number(
        String(rawDuration ?? "").match(/\d+/)?.[0]
    );

    if (![6, 8, 10].includes(duration)) {
        return {
            error: "Select a valid video duration: 6, 8 or 10 seconds."
        };
    }

    const rawResolution = String(
        body?.resolution ?? "480p"
    ).trim().toLowerCase().replace(/\s+/g, "");

    const resolutionAliases = {
        "480": "480p",
        "480p": "480p",
        "720": "720p",
        "720p": "720p",
        "1080": "1080p",
        "1080p": "1080p",
        "2k": "2k",
        "1440p": "2k",
        "4k": "4k",
        "4kmax": "4k",
        "2160p": "4k"
    };

    const resolution = resolutionAliases[rawResolution];

    if (!resolution) {
        return {
            error: "Invalid video resolution."
        };
    }

    // Subscription verification is not configured yet.
    // Never allow a client-side subscription claim to bypass this.
    if (resolution === "2k" || resolution === "4k") {
        return {
            error: "2K and 4K video generation require verified subscription support. This feature is not enabled yet.",
            subscriptionRequired: true
        };
    }

    const base = VIDEO_PRICES[duration];
    const extra = VIDEO_RESOLUTION_EXTRA[resolution];

    return {
        duration,
        resolution,
        base,
        extra,
        cost: base + extra
    };
}

function getRequestPricing(body) {
    const tool = getToolKey(body);

    if (!tool) {
        return {
            error: "Unknown AI tool. Refresh QRVEXA and try again."
        };
    }

    if (tool === "video") {
        const video = getVideoPricing(body);

        if (video.error) return video;

        return {
            tool,
            cost: video.cost,
            video
        };
    }

    return {
        tool,
        cost: TOOL_PRICES[tool]
    };
}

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
// CONFIG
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
// CREDIT BALANCE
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
// TRANSACTION HISTORY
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
// LEGACY WALLET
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
        console.error("Wallet error:", error.message);

        res.status(500).json({
            error: "Could not load wallet"
        });
    }
});

// =====================================
// DAILY LOGIN REWARD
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
        console.error("Conversation error:", error.message);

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
        console.error("Messages error:", error.message);

        res.status(500).json({
            error: "Could not load messages"
        });
    }
});

// =====================================
// SHARED AI REQUEST HANDLER
// =====================================

async function runAiRequest(req, res, creditCost, toolInfo = null) {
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

    try {
        // FIND EXISTING CONVERSATION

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

        // FIND LATEST CONVERSATION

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

        // CREATE CONVERSATION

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

        // CHARGE CREDITS

        let spend = null;

        if (creditCost > 0) {
            const requestId = req.body.requestId || crypto.randomUUID();

            if (
                typeof requestId !== "string" ||
                !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
            ) {
                return res.status(400).json({
                    error: "Invalid requestId. Refresh and try again."
                });
            }

            const { data, error } = await db.rpc(
                "qrvexa_spend_credits_v2",
                {
                    p_amount: creditCost,
                    p_request_id: requestId
                }
            );

            if (error) throw error;

            spend = Array.isArray(data) ? data[0] : data;

            if (
                !spend ||
                !spend.transaction_id ||
                !Number.isFinite(Number(spend.balance))
            ) {
                throw new Error(
                    "Unexpected credit spend response from Supabase"
                );
            }

            if (spend.already_processed) {
                return res.status(409).json({
                    error: "This request was already processed. Send a new request."
                });
            }

            chargedTransactionId = spend.transaction_id;
        }

        // LOAD HISTORY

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

        // SAVE USER MESSAGE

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

        // SSE HEADERS

        res.setHeader(
            "Content-Type",
            "text/event-stream; charset=utf-8"
        );

        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.setHeader("X-Accel-Buffering", "no");

        res.setHeader(
            "X-QRVEXA-Conversation-ID",
            conversation.id
        );

        if (creditCost > 0 && spend) {
            res.setHeader(
                "X-QRVEXA-Credits-Charged",
                String(creditCost)
            );

            res.setHeader(
                "X-QRVEXA-Credits-Balance",
                String(spend.balance)
            );
        }

        res.flushHeaders();

        let fullReply = "";

        // GEMINI STREAMING

        try {
            const response = await ai.models.generateContentStream({
                model: "gemini-3.5-flash-lite",
                contents,

                ...(toolInfo?.instruction
                    ? {
                        config: {
                            systemInstruction: toolInfo.instruction
                        }
                    }
                    : {})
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

            // REFUND ON AI FAILURE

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

            // REMOVE UNANSWERED USER MESSAGE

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
                        error: `AI request failed. Your ${creditCost} credits have been refunded if the refund succeeded.`
                    })}\n\n`
                );

                res.write("data: [DONE]\n\n");
                res.end();
            }

            return;
        }

        // SAVE ASSISTANT RESPONSE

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

        // REFUND AFTER POST-CHARGE FAILURE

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

        if (res.headersSent || res.destroyed) {
            if (!res.destroyed) {
                res.write(
                    `data: ${JSON.stringify({
                        error: "AI request failed"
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
                error: `Not enough credits. You need ${creditCost} credits for this request.`
            });
        }

        if (/INVALID_CREDIT_REQUEST/.test(error.message || "")) {
            return res.status(500).json({
                error: "Supabase credit function does not yet support this amount. Update the credit SQL function first."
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
    runAiRequest(req, res, 2);
});

// =====================================
// AI TOOLS: SERVER-SIDE PRICING
// =====================================

app.post("/api/tools", (req, res) => {
    const pricing = getRequestPricing(req.body);

    if (pricing.error) {
        return res.status(
            pricing.subscriptionRequired ? 403 : 400
        ).json({
            error: pricing.error
        });
    }

    const instruction = getToolInstruction(req.body);

    if (!instruction) {
        return res.status(400).json({
            error: "Tool instruction not found."
        });
    }

    runAiRequest(
        req,
        res,
        pricing.cost,
        {
            tool: pricing.tool,
            instruction,
            video: pricing.video || null
        }
    );
});

// =====================================
// CREDIT PRICE INFORMATION
// =====================================

app.get("/api/pricing", (req, res) => {
    res.json({
        chat: 2,
        tools: TOOL_PRICES,
        video: {
            durationBase: VIDEO_PRICES,
            resolutionExtra: {
                "480p": 0,
                "720p": 20,
                "1080p": 50,
                "2K": 100,
                "4K Max": 200
            },
            subscriptionResolutions: ["2K", "4K Max"]
        }
    });
});

// =====================================
// 404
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
