/* eslint-disable @typescript-eslint/no-explicit-any */
import {
    SearchClient,
    SearchIndexClient,
    AzureKeyCredential,
    SearchIndex,
    SearchDocumentsResult,
} from "@azure/search-documents";

// Environment variables
const AZURE_SEARCH_ENDPOINT = process.env.AZURE_SEARCH_ENDPOINT || "";
const AZURE_SEARCH_ADMIN_KEY = process.env.AZURE_SEARCH_ADMIN_KEY || "";

// Index names
export const JOBS_INDEX_NAME = "jobs-index";
export const COLLEGES_INDEX_NAME = "colleges-index";

// Types for indexed documents
export interface IndexedJob {
    id: string;
    title: string;
    company_name: string;
    location: string;
    via: string;
    description: string;
    apply_link: string;
    indexed_at: string;
}

export interface IndexedCollege {
    id: string;
    college_name: string;
    location: string;
    type: string;
    fees: string;
    placement: string;
    best_suit_for: string[];
}

// Search result types
export interface JobSearchResult {
    jobs: IndexedJob[];
    totalCount: number;
}

export interface CollegeSearchResult {
    colleges: IndexedCollege[];
    totalCount: number;
}

/**
 * Get the SearchIndexClient for managing indexes
 */
export function getSearchIndexClient(): SearchIndexClient {
    if (!AZURE_SEARCH_ENDPOINT || !AZURE_SEARCH_ADMIN_KEY) {
        throw new Error("Azure Search credentials not configured");
    }
    return new SearchIndexClient(
        AZURE_SEARCH_ENDPOINT,
        new AzureKeyCredential(AZURE_SEARCH_ADMIN_KEY)
    );
}

/**
 * Get a SearchClient for a specific index
 */
export function getSearchClient<T extends object>(indexName: string): SearchClient<T> {
    if (!AZURE_SEARCH_ENDPOINT || !AZURE_SEARCH_ADMIN_KEY) {
        throw new Error("Azure Search credentials not configured");
    }
    return new SearchClient<T>(
        AZURE_SEARCH_ENDPOINT,
        indexName,
        new AzureKeyCredential(AZURE_SEARCH_ADMIN_KEY)
    );
}

/**
 * Jobs index schema
 */
export const jobsIndexSchema: SearchIndex = {
    name: JOBS_INDEX_NAME,
    fields: [
        { name: "id", type: "Edm.String", key: true, filterable: false, sortable: false },
        { name: "title", type: "Edm.String", searchable: true, filterable: true, sortable: true },
        { name: "company_name", type: "Edm.String", searchable: true, filterable: true, sortable: true },
        { name: "location", type: "Edm.String", searchable: true, filterable: true, sortable: false },
        { name: "via", type: "Edm.String", searchable: false, filterable: true, sortable: false },
        { name: "description", type: "Edm.String", searchable: true, filterable: false, sortable: false },
        { name: "apply_link", type: "Edm.String", searchable: false, filterable: false, sortable: false },
        { name: "indexed_at", type: "Edm.DateTimeOffset", searchable: false, filterable: true, sortable: true },
    ],
};

/**
 * Colleges index schema
 */
export const collegesIndexSchema: SearchIndex = {
    name: COLLEGES_INDEX_NAME,
    fields: [
        { name: "id", type: "Edm.String", key: true, filterable: false, sortable: false },
        { name: "college_name", type: "Edm.String", searchable: true, filterable: true, sortable: true },
        { name: "location", type: "Edm.String", searchable: true, filterable: true, sortable: false },
        { name: "type", type: "Edm.String", searchable: false, filterable: true, sortable: false },
        { name: "fees", type: "Edm.String", searchable: true, filterable: false, sortable: false },
        { name: "placement", type: "Edm.String", searchable: true, filterable: false, sortable: false },
        { name: "best_suit_for", type: "Collection(Edm.String)", searchable: true, filterable: true, sortable: false },
    ],
};

/**
 * Create or update an index
 */
export async function createOrUpdateIndex(indexSchema: SearchIndex): Promise<void> {
    const indexClient = getSearchIndexClient();

    try {
        // Check if index exists
        await indexClient.getIndex(indexSchema.name);
        // Update existing index
        await indexClient.createOrUpdateIndex(indexSchema);
        console.log(`✅ Index '${indexSchema.name}' updated`);
    } catch (error: any) {
        if (error.statusCode === 404) {
            // Create new index
            await indexClient.createIndex(indexSchema);
            console.log(`✅ Index '${indexSchema.name}' created`);
        } else {
            throw error;
        }
    }
}

/**
 * Index documents in batch
 */
export async function indexDocuments<T extends object>(
    indexName: string,
    documents: T[]
): Promise<void> {
    const searchClient = getSearchClient<T>(indexName);

    // Index in batches of 1000 (Azure Search limit)
    const batchSize = 1000;
    for (let i = 0; i < documents.length; i += batchSize) {
        const batch = documents.slice(i, i + batchSize);
        await searchClient.uploadDocuments(batch);
        console.log(`📤 Indexed ${Math.min(i + batchSize, documents.length)}/${documents.length} documents to '${indexName}'`);
    }
}

/**
 * Search jobs
 */
export async function searchJobs(
    query: string,
    options?: {
        location?: string;
        company?: string;
        top?: number;
        skip?: number;
    }
): Promise<JobSearchResult> {
    const searchClient = getSearchClient<IndexedJob>(JOBS_INDEX_NAME);

    // Build filter
    const filters: string[] = [];
    if (options?.location) {
        filters.push(`search.ismatch('${options.location}', 'location')`);
    }
    if (options?.company) {
        filters.push(`search.ismatch('${options.company}', 'company_name')`);
    }

    const searchOptions: any = {
        top: options?.top || 20,
        skip: options?.skip || 0,
        includeTotalCount: true,
        searchFields: ["title", "company_name", "description", "location"],
    };

    if (filters.length > 0) {
        searchOptions.filter = filters.join(" and ");
    }

    const results: SearchDocumentsResult<IndexedJob> = await searchClient.search(
        query || "*",
        searchOptions
    );

    const jobs: IndexedJob[] = [];
    for await (const result of results.results) {
        jobs.push(result.document);
    }

    return {
        jobs,
        totalCount: results.count || jobs.length,
    };
}

/**
 * Search colleges
 */
export async function searchColleges(
    query: string,
    options?: {
        location?: string;
        type?: string;
        degrees?: string[];
        top?: number;
        skip?: number;
    }
): Promise<CollegeSearchResult> {
    const searchClient = getSearchClient<IndexedCollege>(COLLEGES_INDEX_NAME);

    // Build filter
    const filters: string[] = [];
    if (options?.location) {
        filters.push(`search.ismatch('${options.location}', 'location')`);
    }
    if (options?.type) {
        filters.push(`type eq '${options.type.toLowerCase()}'`);
    }
    if (options?.degrees && options.degrees.length > 0) {
        const degreeFilters = options.degrees.map(d => `best_suit_for/any(s: s eq '${d.toLowerCase()}')`);
        filters.push(`(${degreeFilters.join(" or ")})`);
    }

    const searchOptions: any = {
        top: options?.top || 20,
        skip: options?.skip || 0,
        includeTotalCount: true,
        searchFields: ["college_name", "location", "fees", "placement", "best_suit_for"],
    };

    if (filters.length > 0) {
        searchOptions.filter = filters.join(" and ");
    }

    const results: SearchDocumentsResult<IndexedCollege> = await searchClient.search(
        query || "*",
        searchOptions
    );

    const colleges: IndexedCollege[] = [];
    for await (const result of results.results) {
        colleges.push(result.document);
    }

    return {
        colleges,
        totalCount: results.count || colleges.length,
    };
}

/**
 * Delete all documents from an index
 */
export async function clearIndex(indexName: string): Promise<void> {
    const indexClient = getSearchIndexClient();

    try {
        await indexClient.deleteIndex(indexName);
        console.log(`🗑️ Index '${indexName}' deleted`);
    } catch (error: any) {
        if (error.statusCode !== 404) {
            throw error;
        }
    }
}

/**
 * Check if Azure Search is configured
 */
export function isAzureSearchConfigured(): boolean {
    return !!(AZURE_SEARCH_ENDPOINT && AZURE_SEARCH_ADMIN_KEY);
}
