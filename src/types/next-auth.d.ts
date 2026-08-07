import { DefaultSession } from "next-auth"

declare module "next-auth" {
  interface Session {
    user: {
      id: string
      email: string
      role: string
      firstName: string
      lastName: string
      studioId: string | null
      studioName: string | null
      teacherId: string | null
      isDemoSession?: boolean
      supportAccess?: {
        sessionId: string
        actorUserId: string
        actorEmail: string
        studioId: string
        studioName: string
        reason: string
        startedAt: string
        expiresAt: string
        fullAccess: true
      }
    } & DefaultSession["user"]
  }

  interface User {
    id: string
    email: string
    role: string
    firstName: string
    lastName: string
    studioId: string | null
    studioName: string | null
    teacherId: string | null
    isDemoSession?: boolean
    supportAccess?: {
      sessionId: string
      actorUserId: string
      actorEmail: string
      studioId: string
      studioName: string
      reason: string
      startedAt: string
      expiresAt: string
      fullAccess: true
    }
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string
    email: string
    role: string
    firstName: string
    lastName: string
    studioId: string | null
    studioName: string | null
    teacherId: string | null
    isDemoSession?: boolean
  }
}
