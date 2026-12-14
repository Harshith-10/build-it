"use client";

import { CalendarClock, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { scheduleMcqSection } from "@/actions/admin/mcq";
import { Button } from "@/components/ui/button";
import { DateTimePicker } from "@/components/ui/date-time-picker";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export type FacultyMcqSectionOption = {
  groupId: string;
  groupName: string;
  startTime: Date | string;
  endTime: Date | string;
};

export function McqScheduleSectionDialog({
  examId,
  examTitle,
  sections,
}: {
  examId: string;
  examTitle: string;
  sections: FacultyMcqSectionOption[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState(
    sections[0]?.groupId ?? "",
  );
  const [startTime, setStartTime] = useState(
    sections[0]?.startTime ? new Date(sections[0].startTime).toISOString() : "",
  );
  const [endTime, setEndTime] = useState(
    sections[0]?.endTime ? new Date(sections[0].endTime).toISOString() : "",
  );
  const [saving, setSaving] = useState(false);

  const handleOpen = () => {
    const initial =
      sections.find((s) => s.groupId === selectedGroupId) ?? sections[0];
    if (initial) {
      setSelectedGroupId(initial.groupId);
      setStartTime(new Date(initial.startTime).toISOString());
      setEndTime(new Date(initial.endTime).toISOString());
    }
    setOpen(true);
  };

  const handleGroupChange = (groupId: string) => {
    setSelectedGroupId(groupId);
    const found = sections.find((s) => s.groupId === groupId);
    if (found) {
      setStartTime(new Date(found.startTime).toISOString());
      setEndTime(new Date(found.endTime).toISOString());
    }
  };

  const handleSave = async () => {
    if (!selectedGroupId || !startTime || !endTime) {
      toast.error("Please select section, start time, and end time.");
      return;
    }
    if (new Date(endTime) <= new Date(startTime)) {
      toast.error("End time must be after start time.");
      return;
    }

    setSaving(true);
    try {
      const res = await scheduleMcqSection({
        examId,
        groupId: selectedGroupId,
        startTime,
        endTime,
      });
      if (res.success) {
        toast.success("Section schedule updated successfully.");
        setOpen(false);
        router.refresh();
      } else {
        toast.error(res.error || "Failed to update schedule");
      }
    } finally {
      setSaving(false);
    }
  };

  if (sections.length === 0) return null;

  return (
    <>
      <Button
        variant="default"
        size="sm"
        className="gap-1.5"
        onClick={handleOpen}
      >
        <CalendarClock className="h-4 w-4" />
        Schedule Section
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Schedule MCQ Section</DialogTitle>
            <DialogDescription>
              Set the active exam window for your assigned section in{" "}
              <strong>{examTitle}</strong>.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label className="text-xs">Assigned Section</Label>
              <Select value={selectedGroupId} onValueChange={handleGroupChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Select section" />
                </SelectTrigger>
                <SelectContent>
                  {sections.map((s) => (
                    <SelectItem key={s.groupId} value={s.groupId}>
                      {s.groupName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">Start Date &amp; Time</Label>
              <DateTimePicker
                value={startTime}
                onChange={setStartTime}
                placeholder="Select start time"
              />
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs">End Date &amp; Time</Label>
              <DateTimePicker
                value={endTime}
                onChange={setEndTime}
                placeholder="Select end time"
              />
            </div>
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving}>
              {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save Schedule
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
