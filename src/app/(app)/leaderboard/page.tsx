import { redirect } from "next/navigation";

/** The 90-day leaderboard became Seasons. */
export default function Leaderboard() {
  redirect("/seasons");
}
