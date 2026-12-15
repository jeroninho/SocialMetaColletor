import React, { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PlatformGate } from "@/components/connect-platform";
import { Skeleton } from "@/components/ui/skeleton";
import { Users, Eye, Heart, MessageCircle, Repeat, TrendingUp, Bookmark } from "lucide-react";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { ConnectPlatform, NeedsReconnect } from "@/components/connect-platform";
import { authFetch, getApiUrl } from "@/lib/api-url";

function fmt(n?: number | null) {
  if (n === undefined || n === null) return "—";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

function TwitterContent() {
  const [profile, setProfile] = useState<any>(null);
  const [tweets, setTweets] = useState<any>(null);
  const [analytics, setAnalytics] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [notConnected, setNotConnected] = useState(false);
  const [reconnect, setReconnect] = useState<{ reason?: string } | null>(null);

  useEffect(() => {
    const base = getApiUrl();
    Promise.all([
      authFetch(`${base}twitter/profile`).then(async (r) => {
        if (r.ok) return r.json();
        // Only a 404 with error "not_connected" means "no account"; other 404s
        // (e.g. workspace_not_found) are errors, not a connect prompt.
        if (r.status === 404) {
          const body = await r.json().catch(() => null);
          if (body?.error === "not_connected") setNotConnected(true);
        }
        // A stale status cache can still say "active": the data route answers 409.
        if (r.status === 409) {
          const body = await r.json().catch(() => null);
          if (body?.error === "needs_reconnect") setReconnect({ reason: body.reason });
        }
        return null;
      }),
      authFetch(`${base}twitter/tweets?limit=20`).then((r) => (r.ok ? r.json() : null)),
      authFetch(`${base}twitter/analytics`).then((r) => (r.ok ? r.json() : null)),
    ]).then(([p, t, a]) => {
      setProfile(p);
      setTweets(t);
      setAnalytics(a);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, []);

  if (notConnected) return <ConnectPlatform platform="twitter" />;
  if (reconnect) return <NeedsReconnect platform="twitter" reason={reconnect.reason} />;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      <Card>
        <CardContent className="pt-6">
          {loading ? (
            <div className="flex items-center gap-4">
              <Skeleton className="w-16 h-16 rounded-full" />
              <div className="space-y-2"><Skeleton className="h-5 w-48" /><Skeleton className="h-4 w-72" /></div>
            </div>
          ) : profile ? (
            <div className="flex items-start gap-4">
              {profile.profileImageUrl && <img src={profile.profileImageUrl} alt={profile.name} className="w-16 h-16 rounded-full object-cover" />}
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-semibold">{profile.name}</h2>
                  <Badge variant="outline">X / Twitter</Badge>
                </div>
                <p className="text-sm text-muted-foreground mt-1">@{profile.username}</p>
                {profile.description && <p className="text-sm text-muted-foreground mt-1 max-w-2xl">{profile.description}</p>}
              </div>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { label: "Seguidores", value: fmt(profile?.followersCount), icon: Users },
          { label: "Impressões", value: fmt(analytics?.totalViews), icon: Eye },
          // Real likes of the listed tweets (the analytics payload has no likes total).
          {
            label: "Curtidas (posts listados)",
            value: Array.isArray(tweets?.items)
              ? fmt(tweets.items.reduce((s: number, t: { likeCount?: number | null }) => s + (t.likeCount ?? 0), 0))
              : "—",
            icon: Heart,
          },
          { label: "Taxa Eng.", value: typeof analytics?.averageEngagementRate === "number" ? `${analytics.averageEngagementRate.toFixed(2)}%` : "—", icon: TrendingUp },
        ].map(({ label, value, icon: Icon }) => (
          <Card key={label}>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
              <Icon className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              {loading ? <Skeleton className="h-7 w-20" /> : <div className="text-2xl font-bold">{value}</div>}
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader><CardTitle className="text-base">Tweets</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Conteúdo</TableHead>
                <TableHead className="text-right"><Eye className="w-3.5 h-3.5 inline" /></TableHead>
                <TableHead className="text-right"><Heart className="w-3.5 h-3.5 inline" /></TableHead>
                <TableHead className="text-right"><Repeat className="w-3.5 h-3.5 inline" /></TableHead>
                <TableHead className="text-right"><MessageCircle className="w-3.5 h-3.5 inline" /></TableHead>
                <TableHead className="text-right"><Bookmark className="w-3.5 h-3.5 inline" /></TableHead>
                <TableHead className="text-right">Data</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading
                ? Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>{Array.from({ length: 7 }).map((_, j) => (<TableCell key={j}><Skeleton className="h-4 w-full" /></TableCell>))}</TableRow>
                  ))
                : (tweets?.items ?? []).map((t: any) => (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium max-w-xs truncate">{t.text}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{fmt(t.impressionCount)}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{fmt(t.likeCount)}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{fmt(t.retweetCount)}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{fmt(t.replyCount)}</TableCell>
                      <TableCell className="text-right text-sm tabular-nums">{fmt(t.bookmarkCount)}</TableCell>
                      <TableCell className="text-right text-sm text-muted-foreground">
                        {t.createdAt ? new Date(t.createdAt).toLocaleDateString("pt-BR") : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export default function TwitterPage() {
  return (
    <PlatformGate platform="twitter">
      <TwitterContent />
    </PlatformGate>
  );
}
