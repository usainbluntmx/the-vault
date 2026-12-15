import type { Metadata } from "next";
import Game from "@/components/Game";

export const metadata: Metadata = {
  title: "PLAY — THE VAULT",
};

export default function PlayPage() {
  return <Game />;
}
