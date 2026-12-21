import { buildPartySet, splitArtists } from "@/lib/db/party-engine";
import { deterministicHeat, LANGUAGES } from "@/lib/domain/catalog-meta";
import type { CrowdSize, PartyAnswers, SongCue, TimeVibe } from "@/lib/domain/types";

export interface AiPartyGenerationResult {
  answers: PartyAnswers;
  cues: SongCue[];
  arc_summary: string;
  parsed_intent: {
    languages: string[];
    subtypes: string[];
    time: TimeVibe;
    crowd: CrowdSize;
    energy_curve: number[];
    keywords: string[];
    dj_strategy: string;
  };
  provider: "gemini" | "openai" | "liquid-chrome-architect";
}

function parseNaturalLanguagePrompt(prompt: string, allSongs: SongCue[]): {
  answers: PartyAnswers;
  keywords: string[];
  djStrategy: string;
  arcDescription: string;
} {
  const text = prompt.toLowerCase();
  const detectedLangs: string[] = [];
  for (const lang of LANGUAGES) {
    if (
      text.includes(lang.id) ||
      text.includes(lang.label.toLowerCase()) ||
      (lang.id === "hindi" && /bollywood|desi|bombay|mumbai|delhi/.test(text)) ||
      (lang.id === "gujarati" && /garba|dandiya|navratri/.test(text)) ||
      (lang.id === "english" && /techno|edm|house|pop|hiphop|hip-hop|rave|warehouse|chrome/.test(text))
    ) {
      detectedLangs.push(lang.id);
    }
  }
  if (detectedLangs.length === 0) {
    detectedLangs.push("hindi", "punjabi", "english");
  }

  const detectedSubs: string[] = [];
  if (/retro|90s|2000s|classic|old/.test(text)) detectedSubs.push("hindi:retro");
  if (/sufi|qawwali|spiritual/.test(text)) detectedSubs.push("hindi:sufi");
  if (/romantic|love|date|chill|slow/.test(text)) {
    detectedSubs.push("hindi:romantic", "english:love");
  }
  if (/edm|techno|electronic|rave|chrome|warehouse|club/.test(text)) detectedSubs.push("english:edm");
  if (/hiphop|hip-hop|rap|trap|bars/.test(text)) detectedSubs.push("english:hiphop", "hindi:hiphop");
  if (/wedding|shaadi|sangeet|baraat|mehendi|haldi/.test(text)) detectedSubs.push("punjabi:wedding");
  if (/gym|workout|lift|pump/.test(text)) detectedSubs.push("punjabi:gym");
  if (/kuthu|mass/.test(text)) {
    detectedSubs.push("tamil:kuthu", "tamil:mass", "telugu:kuthu", "telugu:mass");
  }

  let time: TimeVibe = "peak";
  if (/banger|nonstop|rave|crazy|rage|hard|3am|2am|afterparty|warehouse|drop/.test(text)) {
    time = "bangers";
  } else if (/warm|arrive|pregame|pre-game|sunset|start|build/.test(text)) {
    time = "warmup";
  } else if (/wind|late|chill|lounge|cafe|coffee|after|cool|slow/.test(text)) {
    time = "winddown";
  }

  let crowd: CrowdSize = "medium";
  if (/small|4|5|6|intimate|room|flat|apartment|car|drive/.test(text)) crowd = "small";
  if (/large|20|30|40|50|100|dancefloor|hall|club|warehouse|festival/.test(text)) crowd = "large";

  // Match any artist names directly mentioned in the prompt
  const knownArtists = new Set<string>();
  for (const s of allSongs) {
    for (const a of splitArtists(s.artist)) {
      if (a.length >= 4 && text.includes(a.toLowerCase())) {
        knownArtists.add(a);
      }
    }
  }

  const keywords = text
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3);

  const answers: PartyAnswers = {
    languages: [...new Set(detectedLangs)],
    subtypes: [...new Set(detectedSubs)],
    time,
    crowd,
    artists: [...knownArtists],
    occasion: /sangeet/.test(text)
      ? "sangeet"
      : /baraat/.test(text)
        ? "baraat"
        : /mehendi/.test(text)
          ? "mehendi"
          : /haldi/.test(text)
            ? "haldi"
            : /cocktail/.test(text)
              ? "cocktail"
              : /afterparty|after-party|2am|3am/.test(text)
                ? "afterparty"
                : null,
    chrome_mode: /chrome|warehouse|techno|cyber|futuristic/.test(text) ? "warehouse" : null,
    ai_prompt: prompt.trim(),
  };

  const djStrategy =
    time === "warmup"
      ? "Progressive Ascent: starts conversational (E4–E6) and steps cleanly into peak hooks."
      : time === "bangers"
        ? "Maximum Kinetic Drop: locked E8–E10 hooks with zero slow-tempo gaps."
        : time === "winddown"
          ? "Velvet Descent: steps down from upbeat groove into emotional Sufi/romantic cuts."
          : "Dynamic Peak Curve: alternating high-impact drops with crowd sing-alongs.";

  const arcDescription = `Synthesized ${answers.languages.map((l) => l.toUpperCase()).join(" + ")} set (${time.toUpperCase()}, ${crowd.toUpperCase()} room). ${djStrategy}`;

  return { answers, keywords, djStrategy, arcDescription };
}

async function tryExternalAiPlanner(
  prompt: string,
  catalogSample: SongCue[],
): Promise<{
  arc_summary: string;
  selected_ids: string[];
  notes: Record<string, string>;
  provider: "gemini" | "openai";
} | null> {
  const compactCatalog = catalogSample.slice(0, 70).map((s) => ({
    id: s.song_id,
    t: s.title,
    a: s.artist,
    l: s.language,
    sub: s.subtype,
    e: s.energy,
  }));

  const sysPrompt = `You are LIQUID CHROME AI DJ. Given a party prompt and a JSON song catalog, return ONLY valid JSON: {"arc_summary":"short 1-sentence summary","selected_ids":["id1",...20 ids],"notes":{"id1":"short DJ cue note"}}.`;

  if (process.env.GEMINI_API_KEY) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${process.env.GEMINI_API_KEY}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    text: `${sysPrompt}\nPrompt: ${prompt}\nCatalog: ${JSON.stringify(compactCatalog)}`,
                  },
                ],
              },
            ],
            generationConfig: { responseMimeType: "application/json" },
          }),
        },
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: { content?: { parts?: { text?: string }[] } }[];
        };
        const raw = json.candidates?.[0]?.content?.parts?.[0]?.text;
        if (raw) {
          const parsed = JSON.parse(raw) as {
            arc_summary: string;
            selected_ids: string[];
            notes?: Record<string, string>;
          };
          if (Array.isArray(parsed.selected_ids) && parsed.selected_ids.length >= 6) {
            return {
              arc_summary: parsed.arc_summary,
              selected_ids: parsed.selected_ids,
              notes: parsed.notes ?? {},
              provider: "gemini",
            };
          }
        }
      }
    } catch {
      // fallback cleanly
    }
  }

  if (process.env.OPENAI_API_KEY) {
    try {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: sysPrompt },
            {
              role: "user",
              content: `Prompt: ${prompt}\nCatalog: ${JSON.stringify(compactCatalog)}`,
            },
          ],
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: { message?: { content?: string } }[];
        };
        const raw = json.choices?.[0]?.message?.content;
        if (raw) {
          const parsed = JSON.parse(raw) as {
            arc_summary: string;
            selected_ids: string[];
            notes?: Record<string, string>;
          };
          if (Array.isArray(parsed.selected_ids) && parsed.selected_ids.length >= 6) {
            return {
              arc_summary: parsed.arc_summary,
              selected_ids: parsed.selected_ids,
              notes: parsed.notes ?? {},
              provider: "openai",
            };
          }
        }
      }
    } catch {
      // fallback cleanly
    }
  }

  return null;
}

export async function generateAiParty(
  allSongs: SongCue[],
  prompt: string,
): Promise<AiPartyGenerationResult> {
  const { answers, keywords, djStrategy, arcDescription } = parseNaturalLanguagePrompt(
    prompt,
    allSongs,
  );

  // Build baseline scored set
  const built = buildPartySet(allSongs, answers, []);
  let cues = built.cues.slice(0, 24);
  let arcSummary = arcDescription;
  let provider: AiPartyGenerationResult["provider"] = "liquid-chrome-architect";

  // Check if external LLM API is enabled
  const external = await tryExternalAiPlanner(prompt, allSongs);
  if (external) {
    const byId = new Map(allSongs.map((s) => [s.song_id, s]));
    const resolved = external.selected_ids
      .map((id) => byId.get(id))
      .filter((s): s is SongCue => Boolean(s))
      .map((s) => ({
        ...s,
        heat: s.heat?.length ? s.heat : deterministicHeat(s.song_id, s.energy),
        dj_note: external.notes[s.song_id] ?? undefined,
      }));
    if (resolved.length >= 6) {
      cues = resolved;
      arcSummary = external.arc_summary;
      provider = external.provider;
    }
  } else {
    // Annotate each track with intelligent AI DJ transition reasoning
    cues = cues.map((cue, idx) => {
      const prev = cues[idx - 1];
      let note = `Hook drop at ${Math.floor(cue.entry_sec / 60)}:${String(cue.entry_sec % 60).padStart(2, "0")}`;
      if (idx === 0) {
        note = `Set opener · establishes ${cue.language.toUpperCase()} ${cue.subtype} pulse (E${cue.energy})`;
      } else if (prev && cue.energy > prev.energy) {
        note = `Energy lift +${cue.energy - prev.energy} -> peaks the floor`;
      } else if (prev && cue.language !== prev.language) {
        note = `Cross-language pivot (${prev.language} -> ${cue.language})`;
      } else if (cue.energy >= 9) {
        note = `Peak-hour anthem · 1.5s equal-power crossfade`;
      }
      return { ...cue, dj_note: note };
    });
  }

  return {
    answers,
    cues,
    arc_summary: arcSummary,
    parsed_intent: {
      languages: answers.languages,
      subtypes: answers.subtypes,
      time: answers.time,
      crowd: answers.crowd ?? "medium",
      energy_curve: cues.map((c) => c.energy),
      keywords: keywords.slice(0, 12),
      dj_strategy: djStrategy,
    },
    provider,
  };
}
