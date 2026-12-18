"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/context/AuthProvider";
import { errorMessage } from "@/services/apiClient";
import { browserTimeZone } from "@/utils/dates";

const ASKED_KEY = "api-sentinel-name-asked";

/** Asks accounts made before names existed, once. Afterwards the name is in Settings. */
export function NameCard() {
  const { user, updateProfile } = useAuth();
  const [asked, setAsked] = useState(() => typeof window !== "undefined" && localStorage.getItem(ASKED_KEY) === "1");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  if (!user || user.name || asked) return null;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProfile({ name: name.trim(), ...(user?.timeZone ? {} : { timeZone: browserTimeZone() }) });
      toast.success("Name saved");
    } catch (err) {
      toast.error(errorMessage(err, "Could not save your name"));
      setSaving(false);
    }
  }

  return (
    <Card className="py-4">
      <CardContent>
        <form onSubmit={save} className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="grid flex-1 basis-64 gap-1.5">
            <Label htmlFor="add-name">What should we call you?</Label>
            <Input id="add-name" autoComplete="name" placeholder="Full name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? "Saving…" : "Save name"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                localStorage.setItem(ASKED_KEY, "1");
                setAsked(true);
              }}
            >
              Not now
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
