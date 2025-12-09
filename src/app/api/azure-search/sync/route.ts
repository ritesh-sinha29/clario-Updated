/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import {
    createOrUpdateIndex,
    indexDocuments,
    jobsIndexSchema,
    collegesIndexSchema,
    JOBS_INDEX_NAME,
    COLLEGES_INDEX_NAME,
    IndexedJob,
    IndexedCollege,
    isAzureSearchConfigured,
} from "@/lib/azure-search";
import { createClient } from "@supabase/supabase-js";
import { getJson } from "serpapi";

// Fetch jobs from SerpAPI for indexing
async function fetchJobsForIndexing(): Promise<IndexedJob[]> {
    const queries = [
        "software developer India",
        "data scientist India",
        "frontend developer India",
        "backend developer India",
        "full stack developer India",
        "devops engineer India",
        "machine learning engineer India",
        "mobile app developer India",
    ];

    const allJobs: IndexedJob[] = [];
    const seenIds = new Set<string>();

    for (const query of queries) {
        try {
            const response = await getJson({
                api_key: process.env.SERPAPI_KEY,
                engine: "google_jobs",
                google_domain: "google.co.in",
                q: query,
                hl: "en",
                gl: "in",
                location: "India",
            });

            if (Array.isArray(response.jobs_results)) {
                for (const job of response.jobs_results) {
                    // Create a unique ID based on title and company
                    const id = `${job.title}-${job.company_name}`.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();

                    if (!seenIds.has(id)) {
                        seenIds.add(id);
                        allJobs.push({
                            id,
                            title: job.title || "",
                            company_name: job.company_name || "",
                            location: job.location || "",
                            via: job.via || "",
                            description: job.description || "",
                            apply_link: job.apply_options?.[0]?.link || "",
                            indexed_at: new Date().toISOString(),
                        });
                    }
                }
            }

            // Add a small delay to avoid rate limiting
            await new Promise(resolve => setTimeout(resolve, 500));
        } catch (error) {
            console.error(`Error fetching jobs for query '${query}':`, error);
        }
    }

    return allJobs;
}

// Fetch colleges from Supabase for indexing
async function fetchCollegesForIndexing(): Promise<IndexedCollege[]> {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
        console.error("Supabase credentials not configured");
        return [];
    }

    const supabase = createClient(supabaseUrl, supabaseKey);

    const { data, error } = await supabase
        .from("colleges")
        .select("*");

    if (error) {
        console.error("Error fetching colleges from Supabase:", error);
        return [];
    }

    return (data || []).map((college: any) => ({
        id: college.id.toString(),
        college_name: college.college_name || "",
        location: college.location || "",
        type: college.type || "",
        fees: college.fees || "",
        placement: college.placement || "",
        best_suit_for: (college.best_suit_for || []).map((s: string) => s.toLowerCase()),
    }));
}

export async function POST(req: NextRequest) {
    // Check if Azure Search is configured
    if (!isAzureSearchConfigured()) {
        return NextResponse.json(
            { error: "Azure Search is not configured. Please set AZURE_SEARCH_ENDPOINT and AZURE_SEARCH_ADMIN_KEY environment variables." },
            { status: 400 }
        );
    }

    try {
        const body = await req.json();
        const syncType = body.type || "all"; // "jobs" | "colleges" | "all"

        const results: any = {
            success: true,
            synced: [],
        };

        // Sync jobs
        if (syncType === "jobs" || syncType === "all") {
            console.log("🔄 Creating/updating jobs index...");
            await createOrUpdateIndex(jobsIndexSchema);

            console.log("📥 Fetching jobs from SerpAPI...");
            const jobs = await fetchJobsForIndexing();

            if (jobs.length > 0) {
                console.log(`📤 Indexing ${jobs.length} jobs...`);
                await indexDocuments(JOBS_INDEX_NAME, jobs);
                results.synced.push({ type: "jobs", count: jobs.length });
            } else {
                results.synced.push({ type: "jobs", count: 0, message: "No jobs fetched" });
            }
        }

        // Sync colleges
        if (syncType === "colleges" || syncType === "all") {
            console.log("🔄 Creating/updating colleges index...");
            await createOrUpdateIndex(collegesIndexSchema);

            console.log("📥 Fetching colleges from Supabase...");
            const colleges = await fetchCollegesForIndexing();

            if (colleges.length > 0) {
                console.log(`📤 Indexing ${colleges.length} colleges...`);
                await indexDocuments(COLLEGES_INDEX_NAME, colleges);
                results.synced.push({ type: "colleges", count: colleges.length });
            } else {
                results.synced.push({ type: "colleges", count: 0, message: "No colleges found in Supabase" });
            }
        }

        return NextResponse.json(results);
    } catch (error: any) {
        console.error("Sync error:", error);
        return NextResponse.json(
            {
                success: false,
                error: error.message || "Failed to sync data to Azure Search",
                details: error.toString()
            },
            { status: 500 }
        );
    }
}

// GET endpoint to check sync status
export async function GET() {
    if (!isAzureSearchConfigured()) {
        return NextResponse.json({
            configured: false,
            message: "Azure Search is not configured",
        });
    }

    return NextResponse.json({
        configured: true,
        message: "Azure Search is configured. POST to this endpoint to sync data.",
        endpoints: {
            syncAll: "POST /api/azure-search/sync with body: { type: 'all' }",
            syncJobs: "POST /api/azure-search/sync with body: { type: 'jobs' }",
            syncColleges: "POST /api/azure-search/sync with body: { type: 'colleges' }",
        },
    });
}
