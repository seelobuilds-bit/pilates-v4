import { db } from "@/lib/db"

export function fetchStudioClassTypes(studioId: string, options: { includeInactive?: boolean } = {}) {
  return db.classType.findMany({
    where: {
      studioId,
      ...(options.includeInactive ? {} : { isActive: true }),
    },
    orderBy: { name: "asc" },
  })
}

export function fetchStudioLocations(studioId: string) {
  return db.location.findMany({
    where: { studioId },
    orderBy: { name: "asc" },
  })
}

export function fetchStudioTeachers(studioId: string) {
  return db.teacher.findMany({
    where: { studioId },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      },
    },
    orderBy: { createdAt: "desc" },
  })
}
