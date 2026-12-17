import { defineHead } from "void";

export const head = defineHead((c) => ({ title: `Room ${c.req.param("code")?.toUpperCase()} · Scrum Poker` }));
