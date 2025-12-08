/* eslint-disable @typescript-eslint/no-explicit-any */
import { z } from "zod";
import { StructuredOutputParser } from "@langchain/core/output_parsers";
import { AzureChatOpenAI } from "@langchain/openai";
import { NextResponse } from "next/server";
import { jsonrepair } from "jsonrepair";

// schema non-strict
const RoadmapSchema = z.object({
  roadmapTitle: z.string().optional(),
  description: z.string().optional(),
  duration: z.string().optional(),
  initialNodes: z
    .array(
      z.object({
        id: z.string().optional(),
        type: z.string().optional(),
        position: z
          .object({
            x: z.number().optional(),
            y: z.number().optional(),
          })
          .optional(),
        data: z
          .object({
            title: z.string().optional(),
            description: z.string().optional(),
            link: z.string().optional(),
          })
          .optional(),
      })
    )
    .optional(),
  initialEdges: z
    .array(
      z.object({
        id: z.string().optional(),
        source: z.string().optional(),
        target: z.string().optional(),
      })
    )
    .optional(),
});

const parser = StructuredOutputParser.fromZodSchema(RoadmapSchema as any);


console.log("DEPLOY:", process.env.AZURE_OPENAI_DEPLOYMENT_NAME);
console.log("ENDPOINT:", process.env.AZURE_OPENAI_ENDPOINT);
console.log("KEY?", !!process.env.AZURE_OPENAI_API_KEY);


const model = new AzureChatOpenAI({
  azureOpenAIApiKey: process.env.AZURE_OPENAI_API_KEY,
  azureOpenAIEndpoint: process.env.AZURE_OPENAI_ENDPOINT,
  azureOpenAIApiDeploymentName: process.env.AZURE_OPENAI_DEPLOYMENT_NAME,
  azureOpenAIApiVersion: "2024-04-01-preview",
  //temperature: 0.3,
  //maxTokens: 2000,
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const field = body.field || "Software Developer";
    const startingLevel = body.startingLevel || "Beginner";
    const targetLevel = body.targetLevel || "Professional";
    const timeframe = body.timeframe || "6 months";
    
    const formatInstructions = parser.getFormatInstructions();

    const firstPrompt = `
You are an expert roadmap generator.

Task: Create a concise learning roadmap for a "${field}".

User Context:
- Starting Level: ${startingLevel}
- Target Level: ${targetLevel}
- Timeframe: ${timeframe}

Requirements:
1. Roadmap must include:
   - roadmapTitle (short, engaging title of the roadmap)
   - description (1-2 lines summary explaining the journey)
   - duration (overall learning time estimate, e.g. "${timeframe}")

2. initialNodes (5-8 topics):
   - Split into levels appropriate for ${startingLevel} to ${targetLevel}:
     * Foundation/Basics (2-3 nodes)
     * Intermediate/Core (2-3 nodes)
     * Advanced/Specialization (1-2 nodes)
   - Each node must have:
     • id: unique string (e.g. "node-1", "node-2", "node-3")
     • type: "default"
     • position: { x, y } → numeric values
       - x: spread horizontally 100-700
       - y: layer vertically (Foundation: 50-100, Intermediate: 200-250, Advanced: 350-400)
     • data:
       - title: short, clear name of the topic (e.g., "HTML & CSS Basics")
       - description: 1-2 line explanation of what to learn
       - link: a relevant, working reference link (prefer: MDN, freeCodeCamp, W3Schools, official docs)

3. initialEdges:
   - Each edge must connect nodes logically from Basics → Intermediate → Advanced.
   - Show clear learning prerequisites and dependencies
   - Each edge must have:
     • id: unique string (e.g. "edge-1-2" connecting node-1 to node-2)
     • source: source node id
     • target: target node id

Additional Rules:
- No extra commentary — only return valid JSON.
- JSON must strictly follow the schema.
- All links must be real, working URLs (start with http:// or https://)
- Make content practical and actionable for ${startingLevel} learners

${formatInstructions}
`;

    const firstResponse = await model.invoke(firstPrompt);
    // Try to repair raw JSON from first LLM
    let repairedJSON: string;
    try {
      repairedJSON = jsonrepair(firstResponse.content as string);
    } catch {
      repairedJSON = firstResponse.content as string;
    }

    // console.log("First LLM raw (possibly incomplete):", repairedJSON);

    // Second LLM to check and complete if necessary

    const secondPrompt = `
Here is the generated roadmap JSON for "${field}" (${startingLevel} to ${targetLevel}):
${repairedJSON}

Validate and repair the roadmap if needed. The JSON must satisfy ALL these conditions:

1. Has a meaningful roadmapTitle, description, and duration.
2. initialNodes:
   - Contains 5-8 topics appropriate for ${startingLevel} to ${targetLevel} progression
   - Each node must have:
     • id (unique string)
     • type ("default")
     • position with numeric x, y (not strings)
     • data containing:
       - title (short, clear topic name)
       - description (1-2 lines explanation)
       - link (valid URL starting with http:// or https://)
3. initialEdges:
   - All nodes are connected in a clear logical sequence (basics → intermediate → advanced).
   - Each edge has id, source, and target matching valid node ids.
   - No orphaned nodes (every node should be connected).
4. Content is concise, useful, and relevant to the "${field}" roadmap.

Rules:
- If the JSON already satisfies all requirements, return it unchanged.
- If anything is missing, incomplete, or poorly structured, correct it while keeping the original intent.
- Do NOT add extra commentary or text outside of JSON.
- Output must be valid JSON only, strictly following the schema.
- Ensure all position values are numbers, not strings.

${formatInstructions}
`;

    const secondResponse = await model.invoke(secondPrompt);

    let secondRepairedJSON: string;
    try {
      secondRepairedJSON = jsonrepair(secondResponse.content as string);
    } catch (repairErr) {
      console.warn(
        "Second JSON repair failed, using raw LLM output",
        repairErr
      );
      secondRepairedJSON = secondResponse.content as string;
    }

    const finalParsed = await parser.parse(secondRepairedJSON);

    return NextResponse.json(finalParsed);
  } catch (error: any) {
    console.error("Roadmap generation error:", error);
    return NextResponse.json(
      { 
        error: error.message,
        details: "Failed to generate roadmap."
      }, 
      { status: 500 }
    );
  }
}