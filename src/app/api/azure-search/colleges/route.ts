/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextRequest, NextResponse } from "next/server";
import {
    searchColleges,
    isAzureSearchConfigured,
    IndexedCollege,
} from "@/lib/azure-search";
import { createClient } from "@/lib/supabase/client";

// Fallback to Supabase
async function fetchCollegesFromSupabase(
    options: {
        location?: string;
        type?: string;
        page?: number;
        limit?: number;
    }
): Promise<{ colleges: IndexedCollege[]; totalCount: number }> {
    const supabase = createClient();
    const page = options.page || 1;
    const limit = options.limit || 20;
    const from = (page - 1) * limit;
    const to = from + limit - 1;

    let query = supabase.from("colleges").select("*", { count: "exact" });

    if (options.type) {
        query = query.eq("type", options.type.toLowerCase());
    }

    if (options.location && options.location.trim() !== "") {
        query = query.ilike("location", `%${options.location.trim()}%`);
    }

    const { data, error, count } = await query
        .order("id", { ascending: true })
        .range(from, to);

    if (error) {
        console.error("Supabase fallback error:", error);
        return { colleges: [], totalCount: 0 };
    }

    const colleges: IndexedCollege[] = (data || []).map((college: any) => ({
        id: college.id.toString(),
        college_name: college.college_name || "",
        location: college.location || "",
        type: college.type || "",
        fees: college.fees || "",
        placement: college.placement || "",
        best_suit_for: college.best_suit_for || [],
    }));

    return { colleges, totalCount: count || colleges.length };
}

export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const query = searchParams.get("q") || "";
    const location = searchParams.get("location") || undefined;
    const type = searchParams.get("type") || undefined;
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "20");
    const degrees = searchParams.get("degrees")?.split(",").filter(Boolean) || undefined;

    // Try Azure Search first
    if (isAzureSearchConfigured()) {
        try {
            const result = await searchColleges(query, {
                location,
                type,
                degrees,
                top: limit,
                skip: (page - 1) * limit,
            });

            // If Azure Search returns results, use them
            if (result.colleges.length > 0) {
                return NextResponse.json({
                    source: "azure-search",
                    colleges: result.colleges,
                    totalCount: result.totalCount,
                    page,
                    limit,
                });
            }

            // If Azure Search is configured but no results, fall through to Supabase
            console.log("Azure Search returned no results, falling back to Supabase");
        } catch (error) {
            console.error("Azure Search error, falling back to Supabase:", error);
        }
    }

    // Fallback to Supabase
    try {
        const result = await fetchCollegesFromSupabase({
            location,
            type,
            page,
            limit,
        });

        return NextResponse.json({
            source: "supabase",
            colleges: result.colleges,
            totalCount: result.totalCount,
            page,
            limit,
        });
    } catch (error) {
        console.error("All college search sources failed:", error);
        return NextResponse.json(
            { error: "Failed to fetch colleges", colleges: [], totalCount: 0 },
            { status: 500 }
        );
    }
}
