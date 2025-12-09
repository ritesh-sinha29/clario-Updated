/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import {
    searchJobs,
    isAzureSearchConfigured,
    IndexedJob,
    indexDocuments,
    JOBS_INDEX_NAME,
    createOrUpdateIndex,
    jobsIndexSchema,
} from "@/lib/azure-search";
import { getJson } from "serpapi";

// Fetch jobs from SerpAPI (used for syncing new data)
async function fetchJobsFromSerpAPI(query: string): Promise<IndexedJob[]> {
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

        const jobs: IndexedJob[] = Array.isArray(response.jobs_results)
            ? response.jobs_results.map((job: any) => {
                const id = `${job.title}-${job.company_name}`.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();
                return {
                    id,
                    title: job.title || "",
                    company_name: job.company_name || "",
                    location: job.location || "",
                    via: job.via || "",
                    description: job.description || "",
                    apply_link: job.apply_options?.[0]?.link || "",
                    indexed_at: new Date().toISOString(),
                };
            })
            : [];

        return jobs;
    } catch (error) {
        console.error("SerpAPI error:", error);
        return [];
    }
}

// Sync fresh jobs to Azure Search index
async function syncJobsToAzureSearch(query: string): Promise<number> {
    if (!isAzureSearchConfigured()) return 0;

    try {
        const jobs = await fetchJobsFromSerpAPI(query);
        if (jobs.length > 0) {
            await createOrUpdateIndex(jobsIndexSchema);
            await indexDocuments(JOBS_INDEX_NAME, jobs);
            console.log(`✅ Synced ${jobs.length} jobs to Azure Search for query: ${query}`);
            return jobs.length;
        }
        return 0;
    } catch (error) {
        console.error("Sync error:", error);
        return 0;
    }
}

export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q") || "software developer";
    const location = searchParams.get("location") || undefined;
    const top = parseInt(searchParams.get("top") || "20");
    const skip = parseInt(searchParams.get("skip") || "0");
    const refresh = searchParams.get("refresh") === "true"; // Force refresh from SerpAPI

    // Check if Azure Search is configured
    if (!isAzureSearchConfigured()) {
        return NextResponse.json({
            error: "Azure Search is not configured",
            jobs: [],
            totalCount: 0,
        }, { status: 400 });
    }

    try {
        // If refresh is requested, sync new jobs first
        if (refresh) {
            console.log("🔄 Refreshing jobs from SerpAPI...");
            const syncedCount = await syncJobsToAzureSearch(query);
            console.log(`✅ Refreshed ${syncedCount} jobs`);

            // Small delay to allow Azure Search to index
            await new Promise(resolve => setTimeout(resolve, 1000));
        }

        // Search jobs from Azure AI Search
        console.log(`🔍 Searching Azure AI Search for: ${query}`);
        const result = await searchJobs(query, {
            location,
            top,
            skip,
        });

        // If no results found and we haven't refreshed, try to sync and search again
        if (result.jobs.length === 0 && !refresh) {
            console.log("📥 No cached jobs found, syncing from SerpAPI...");
            const syncedCount = await syncJobsToAzureSearch(query);

            if (syncedCount > 0) {
                // Wait for indexing and search again
                await new Promise(resolve => setTimeout(resolve, 1500));

                const newResult = await searchJobs(query, {
                    location,
                    top,
                    skip,
                });

                return NextResponse.json({
                    source: "azure-ai-search",
                    jobs: newResult.jobs,
                    totalCount: newResult.totalCount,
                    freshlyIndexed: true,
                });
            }
        }

        return NextResponse.json({
            source: "azure-ai-search",
            jobs: result.jobs,
            totalCount: result.totalCount,
            freshlyIndexed: false,
        });

    } catch (error: any) {
        console.error("Azure Search error:", error);
        return NextResponse.json({
            error: error.message || "Failed to search jobs",
            jobs: [],
            totalCount: 0,
        }, { status: 500 });
    }
}

// POST endpoint to manually refresh/sync jobs
export async function POST(req: NextRequest) {
    if (!isAzureSearchConfigured()) {
        return NextResponse.json({
            error: "Azure Search is not configured",
        }, { status: 400 });
    }

    try {
        const body = await req.json();
        const queries = body.queries || [
            "software developer",
            "frontend developer",
            "backend developer",
            "data scientist",
            "devops engineer",
        ];

        let totalSynced = 0;
        for (const query of queries) {
            const count = await syncJobsToAzureSearch(query);
            totalSynced += count;
            // Small delay between queries
            await new Promise(resolve => setTimeout(resolve, 500));
        }

        return NextResponse.json({
            success: true,
            message: `Synced ${totalSynced} jobs to Azure AI Search`,
            totalSynced,
        });
    } catch (error: any) {
        return NextResponse.json({
            error: error.message || "Failed to sync jobs",
        }, { status: 500 });
    }
}
