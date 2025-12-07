import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import axios from "axios";
import bodyParser from "body-parser";

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(bodyParser.json());
// === Fix for Android WebView CORS ===
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  
  if (req.method === "OPTIONS") {
    return res.sendStatus(200);
  }
  
  next();
});

// === In-memory counter (for ad logic) ===
let searchCount = 0;

// === Load API keys from .env ===
const YOUTUBE_API_KEY = process.env.YOUTUBE_API_KEY;
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

// === Root route ===
app.get("/", (req, res) => {
  res.send("✅ ALTsearch backend is running");
});

// === Utility functions for external sources ===
async function wikiSearch(query) {
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&format=json&origin=*`;
    const { data } = await axios.get(url);
    return data.query.search.slice(0, 5).map((s) => ({
      title: s.title,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(s.title)}`,
      snippet: s.snippet.replace(/<\/?[^>]+(>|$)/g, ""), // remove HTML tags
      source: "Wikipedia",
    }));
  } catch (err) {
    console.warn("Wikipedia API error:", err.message);
    return [];
  }
}

async function pubmedSearch(query) {
  try {
    const esearch = `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&retmode=json&term=${encodeURIComponent(
      query
    )}`;
    const { data } = await axios.get(esearch);
    const ids = data.esearchresult.idlist.slice(0, 5);
    return ids.map(
      (id) => ({
        title: `PubMed article ${id}`,
        url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`,
        snippet: `PubMed article ID ${id} related to "${query}".`,
        source: "PubMed",
      })
    );
  } catch (err) {
    console.warn("PubMed API error:", err.message);
    return [];
  }
}

function duckDuckGoSearch(query) {
  return [
    {
      title: `DuckDuckGo search for "${query}"`,
      url: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
      snippet: "View more results on DuckDuckGo.",
      source: "DuckDuckGo",
    },
  ];
}

function patentSearch(query) {
  return [
    {
      title: `Patent search for "${query}"`,
      url: `https://patents.google.com/?q=${encodeURIComponent(query)}`,
      snippet: "Search patents relevant to your topic.",
      source: "Google Patents",
    },
  ];
}

function rumbleSearch(query) {
  return [
    {
      title: `Rumble videos for "${query}"`,
      url: `https://rumble.com/search/video?q=${encodeURIComponent(query)}`,
      snippet: "Watch related videos on Rumble.",
      source: "Rumble",
    },
  ];
}

// === Search endpoint ===
app.post("/api/search", async (req, res) => {
  try {
    const { query } = req.body;
    if (!query) return res.status(400).json({ error: "Missing search query" });

    searchCount += 1;
    const showInterstitialAd = searchCount % 10 === 0;

    // === Step 1: YouTube ===
    let youtubeResults = [];
    try {
      const ytResponse = await axios.get(
        "https://www.googleapis.com/youtube/v3/search",
        {
          params: {
            part: "snippet",
            q: query,
            maxResults: 5,
            type: "video",
            key: YOUTUBE_API_KEY,
          },
        }
      );
      youtubeResults = ytResponse.data.items.map((item) => ({
        title: item.snippet.title,
        url: `https://www.youtube.com/watch?v=${item.id.videoId}`,
        snippet: item.snippet.description,
        source: "YouTube",
      }));
    } catch (ytError) {
      console.warn("YouTube API error:", ytError.message);
    }

    // === Step 2: Independent / alternative sources ===
    const independentResults = [
      {
        title: "Independent Source 1",
        url: "https://example.com/alt1",
        snippet: `Independent article related to "${query}".`,
        source: "Independent Web",
      },
      {
        title: "Community Source 2",
        url: "https://altcommunity.net/alt2",
        snippet: `Community discussion about "${query}".`,
        source: "Community Web",
      },
    ];

    // === Step 3: Fetch additional sources in parallel ===
    const [wikiResults, pubmedResults] = await Promise.all([
      wikiSearch(query),
      pubmedSearch(query),
    ]);

    const ddgResults = duckDuckGoSearch(query);
    const patentResults = patentSearch(query);
    const rumbleResults = rumbleSearch(query);

    // === Step 4: AI Summary ===
    let aiSummary = "";
    try {
      const aiResponse = await axios.post(
        "https://api.openai.com/v1/chat/completions",
        {
          model: "gpt-4o-mini",
          messages: [
            {
              role: "system",
              content:
                "You are an independent analyst who focuses on uncovering underreported, alternative, or non-mainstream perspectives — while staying factual and avoiding conspiracy or misinformation. Write concisely and neutrally.",
            },
            {
              role: "user",
              content: `Provide a short summary of alternative viewpoints, small-media discussions, and non-corporate takes related to: "${query}".`,
            },
          ],
        },
        {
          headers: {
            Authorization: `Bearer ${OPENAI_API_KEY}`,
            "Content-Type": "application/json",
          },
        }
      );
      aiSummary = aiResponse.data.choices[0]?.message?.content || "";
    } catch (aiError) {
      console.warn("OpenAI API error:", aiError.message);
      aiSummary = "(AI summary unavailable)";
    }

    // === Step 5: Combine results ===
    const allResults = [
      ...independentResults,
      ...youtubeResults,
      ...wikiResults,
      ...pubmedResults,
      ...ddgResults,
      ...patentResults,
      ...rumbleResults,
    ];

    res.json({
      query,
      results: allResults,
      aiSummary,
      ad: {
        banner: true,
        interstitial: showInterstitialAd,
      },
      totalSearches: searchCount,
    });
  } catch (err) {
    console.error("Search error:", err);
    res.status(500).json({ error: "Server error performing search" });
  }
});

// === Start server ===
app.listen(PORT, "0.0.0.0", () => {
  console.log(`✅ ALTsearch backend running at http://0.0.0.0:${PORT}`);
});
