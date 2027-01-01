"use client";

import type { FirstSearches, Outreach } from "@openreach/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import type { Me, SignInOptions } from "./auth";

export type Project = {
  id: string;
  name: string;
  domain: string | null;
  description?: string | null;
  /** Niche and problem words that seed the searches. */
  keywords?: string[];
  competitors?: string[];
  context?: Record<string, unknown>;
  /** Who message drafts come from, what they offer and how they sound. */
  outreach?: Outreach;
  /** The most the app may spend for this project in a month, USD. */
  monthlyLimitUsd?: number | null;
  firstSearches?: FirstSearches | null;
  locationCode: number;
  locationName: string;
  /** ISO 3166-1 alpha-2, lowercase. */
  country: string;
  language: string;
  createdAt: string;
};

export const useSignInOptions = () => useQuery({ queryKey: ["sign-in-options"], queryFn: () => api<SignInOptions>("/sign-in-options"), staleTime: 60_000 });

export const useMe = () => useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/me"), staleTime: 60_000 });

export const useProjects = () => useQuery({ queryKey: ["projects"], queryFn: () => api<Project[]>("/projects") });

export const useProject = (projectId: string) =>
  useQuery({ queryKey: ["project", projectId], queryFn: () => api<Project>(`/projects/${projectId}`) });
