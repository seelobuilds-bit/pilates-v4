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
