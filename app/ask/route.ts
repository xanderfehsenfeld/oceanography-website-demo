import { redirect } from "next/navigation"

/** A short link to Ask the Data that fills the whole window */
export const GET = () => redirect("/interactive/ask?fullscreen")
