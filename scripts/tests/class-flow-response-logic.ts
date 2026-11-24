import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  articlePreview,
  buildMobileClassFlowDetailResponse,
  buildMobileClassFlowsCatalogResponse,
} from "../../src/lib/class-flows/response"

// The iPhone app decodes these replies strictly: a field its model declares without "?" must be in
// the reply and not null, or the whole screen fails with "The data couldn't be read because it is
// missing." (24 Nov 2026: related videos were sent without tags, so no class flow sharing a category
// with another one could be opened.) Read from the app's own models so the two can't drift apart.
const swiftModels = ["NativeFeatureClient.swift", "StudioAppBootstrap.swift", "RoleWorkspace.swift"]
  .map((file) =>
    readFileSync(join(process.cwd(), "ios-swift/CurrentNativeFoundation/Sources/CurrentNativeFoundation", file), "utf8")
  )
  .join("\n")

function swiftDeclarationBody(kind: "struct" | "enum", name: string) {
  return new RegExp(`public ${kind} ${name}\\b[^{]*\\{([\\s\\S]*?)\\n\\}`).exec(swiftModels)?.[1] ?? null
}

const swiftScalars: Record<string, (value: unknown) => boolean> = {
  String: (value) => typeof value === "string",
  Int: (value) => Number.isInteger(value),
  Double: (value) => typeof value === "number",
  Bool: (value) => typeof value === "boolean",
}

function assertIphoneAppCanDecode(value: unknown, swiftType: string, where: string) {
  const optional = swiftType.endsWith("?")
  const type = optional ? swiftType.slice(0, -1) : swiftType
  if (value === undefined || value === null) {
    assert.ok(optional, `${where} is missing, but the iPhone app needs it (${swiftType})`)
    return
  }

  const itemType = /^\[(.+)\]$/.exec(type)?.[1]
  if (itemType) {
    assert.ok(Array.isArray(value), `${where} must be a list`)
    value.forEach((item, index) => assertIphoneAppCanDecode(item, itemType, `${where}[${index}]`))
    return
  }

  if (swiftScalars[type]) {
    assert.ok(swiftScalars[type](value), `${where} must be a ${type}`)
    return
  }

  const enumBody = swiftDeclarationBody("enum", type)
  if (enumBody) {
    const allowed = Array.from(enumBody.matchAll(/case \w+ = "([^"]+)"/g), (match) => match[1])
    assert.ok(allowed.includes(String(value)), `${where} must be one of ${allowed.join(", ")}`)
    return
  }

  const structBody = swiftDeclarationBody("struct", type)
  assert.ok(structBody, `iPhone model ${type} not found`)
  assert.doesNotMatch(structBody, /CodingKeys|init\(from/, `${type} decodes by hand, so this check no longer applies`)
  assert.equal(typeof value, "object", `${where} must be an object`)
  for (const [, field, fieldType] of structBody.matchAll(/^\s*(?:public )?(?:let|var) (\w+): ([^={]+?)\s*$/gm)) {
    assertIphoneAppCanDecode((value as Record<string, unknown>)[field], fieldType, `${where}.${field}`)
  }
}

function run() {
  const studio = {
    id: "studio_1",
    name: "Studio One",
    subdomain: "studio-one",
    primaryColor: "#111111",
    currency: "USD",
  }

  const catalog = buildMobileClassFlowsCatalogResponse({
    role: "TEACHER",
    studio,
    filters: {
      categoryId: null,
      type: "VIDEO",
      difficulty: null,
      featuredOnly: false,
      search: "core",
    },
    categories: [
      {
        id: "cat_1",
        name: "Reformer",
        description: null,
        icon: "dumbbell",
        color: "#7ED321",
        contents: [
          {
            id: "content_1",
            title: "Core Flow",
            description: "Focus on core",
            type: "VIDEO",
            difficulty: "BEGINNER",
            duration: 45,
            videoUrl: "https://example.com/video",
            pdfUrl: null,
            thumbnailUrl: null,
            isFeatured: true,
            tags: ["core"],
          },
        ],
      },
      {
        id: "cat_empty",
        name: "Empty",
        description: null,
        icon: null,
        color: null,
        contents: [],
      },
    ],
    featured: [
      {
        id: "content_1",
        title: "Core Flow",
        description: "Focus on core",
        type: "VIDEO",
        difficulty: "BEGINNER",
        duration: 45,
        videoUrl: "https://example.com/video",
        pdfUrl: null,
        thumbnailUrl: null,
        isFeatured: true,
        tags: ["core"],
      },
    ],
    progressRows: [
      {
        contentId: "content_1",
        isCompleted: true,
        progressPercent: 100,
        lastViewedAt: new Date("2026-03-01T10:00:00.000Z"),
        completedAt: new Date("2026-03-01T11:00:00.000Z"),
        notes: "Great class",
      },
    ],
    recentRequests: [
      {
        id: "request_1",
        title: "Advanced cueing",
        status: "PENDING",
        createdAt: new Date("2026-03-02T00:00:00.000Z"),
        preferredDate1: null,
        scheduledDate: null,
      },
    ],
  })

  assert.equal(catalog.categories.length, 1)
  assert.equal(catalog.stats.totalContent, 1)
  assert.equal(catalog.stats.pendingTrainingRequests, 1)
  assert.equal(catalog.categories[0].contents[0].progress?.progressPercent, 100)

  const detail = buildMobileClassFlowDetailResponse({
    role: "TEACHER",
    studio,
    content: {
      id: "content_1",
      title: "Core Flow",
      description: "Focus on core",
      type: "VIDEO",
      difficulty: "BEGINNER",
      duration: 45,
      videoUrl: "https://example.com/video",
      pdfUrl: null,
      thumbnailUrl: null,
      articleContent: "   " + "A".repeat(500),
      isFeatured: true,
      tags: ["core"],
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
      updatedAt: new Date("2026-03-03T00:00:00.000Z"),
      category: {
        id: "cat_1",
        name: "Reformer",
        description: null,
        icon: "dumbbell",
        color: "#7ED321",
      },
    },
    categoryContentCount: 3,
    relatedRows: [
      {
        id: "content_2",
        title: "Power Flow",
        description: null,
        type: "VIDEO",
        difficulty: "INTERMEDIATE",
        duration: 50,
        thumbnailUrl: null,
        isFeatured: false,
        tags: ["power"],
      },
      {
        id: "content_3",
        title: "Tagless Flow",
        description: "Saved before tags were filled in",
        type: "VIDEO",
        difficulty: "BEGINNER",
        duration: null,
        thumbnailUrl: null,
        isFeatured: false,
        tags: null,
      },
    ],
    progressRows: [
      {
        contentId: "content_1",
        isCompleted: true,
        progressPercent: 100,
        lastViewedAt: new Date("2026-03-01T10:00:00.000Z"),
        completedAt: new Date("2026-03-01T11:00:00.000Z"),
        notes: "Great class",
      },
    ],
    recentRequests: [
      {
        id: "request_1",
        title: "Advanced cueing",
        status: "SCHEDULED",
        createdAt: new Date("2026-03-02T00:00:00.000Z"),
        preferredDate1: null,
        scheduledDate: null,
      },
    ],
    canUpdateProgress: true,
  })

  assert.equal(detail.stats.requestCount, 1)
  assert.equal(detail.stats.relatedContentCount, 2)
  assert.equal(detail.permissions.canUpdateProgress, true)
  assert.equal(detail.content.articlePreview?.endsWith("..."), true)
  assert.equal(detail.relatedContent[0].progress, null)
  assert.deepEqual(detail.relatedContent[0].tags, ["power"])
  assert.deepEqual(detail.relatedContent[1].tags, [])
  assert.equal(detail.relatedContent[1].description, "Saved before tags were filled in")

  assertIphoneAppCanDecode(catalog, "MobileClassFlowsResponse", "catalog")
  assertIphoneAppCanDecode(detail, "MobileClassFlowDetailResponse", "detail")

  assert.equal(articlePreview("hello"), "hello")
  assert.equal(articlePreview(""), null)

  console.log("Class flow response logic passed")
}

run()
