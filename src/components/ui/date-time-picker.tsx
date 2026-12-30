import { useState } from 'react';
import { format } from 'date-fns';
import { Calendar as CalendarIcon } from 'lucide-react';
import { cn } from 'cn';
import { Button } from '@/components/ui/button';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function withTime(date: Date, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  const next = new Date(date);
  next.setHours(
    Number.isFinite(hours) ? hours : 0,
    Number.isFinite(minutes) ? minutes : 0,
    0,
    0,
  );
  return next;
}

const HOURS = Array.from({ length: 24 }, (_, index) => pad(index));
const MINUTES = Array.from({ length: 60 }, (_, index) => pad(index));

export function DateTimePicker({
  value,
  onChange,
  placeholder = 'Pick date & time',
  defaultTime = '00:00',
  ariaLabel,
  className,
}: {
  value: number | null;
  onChange: (value: number | null) => void;
  placeholder?: string;
  defaultTime?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = value !== null ? new Date(value) : undefined;
  const hours = selected ? pad(selected.getHours()) : defaultTime.slice(0, 2);
  const minutes = selected ? pad(selected.getMinutes()) : defaultTime.slice(3, 5);

  const setTime = (nextHours: string, nextMinutes: string) => {
    if (!selected) return;
    onChange(withTime(selected, `${nextHours}:${nextMinutes}`).getTime());
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            aria-label={ariaLabel}
            className={cn(
              'h-9 w-full justify-between gap-2 rounded-lg border-[var(--cv-border-strong)] bg-[var(--cv-surface)] px-3 text-left text-xs font-normal text-[var(--cv-ink)] shadow-none hover:bg-[var(--cv-surface-tonal)]',
              !selected && 'text-[var(--cv-ink-muted)]',
              className,
            )}
          />
        }
      >
        <span className="truncate">
          {selected ? format(selected, 'dd MMM yyyy, HH:mm') : placeholder}
        </span>
        <CalendarIcon className="h-4 w-4 shrink-0 text-[var(--cv-ink-muted)]" />
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(day) => {
            if (!day) {
              onChange(null);
              return;
            }
            const time = selected
              ? `${pad(selected.getHours())}:${pad(selected.getMinutes())}`
              : defaultTime;
            onChange(withTime(day, time).getTime());
          }}
        />
        <div className="flex items-center gap-2 border-t border-[var(--cv-border)] p-3">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--cv-ink-muted)]">
            Time
          </span>
          <Select
            value={hours}
            disabled={!selected}
            onValueChange={(next) => {
              if (next) setTime(next, minutes);
            }}
          >
            <SelectTrigger aria-label="Hour" className="h-8 w-[64px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-60">
              {HOURS.map((hour) => (
                <SelectItem key={hour} value={hour} className="text-xs">
                  {hour}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-xs text-[var(--cv-ink-muted)]">:</span>
          <Select
            value={minutes}
            disabled={!selected}
            onValueChange={(next) => {
              if (next) setTime(hours, next);
            }}
          >
            <SelectTrigger aria-label="Minute" className="h-8 w-[64px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="max-h-60">
              {MINUTES.map((minute) => (
                <SelectItem key={minute} value={minute} className="text-xs">
                  {minute}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="ml-auto flex items-center gap-1.5">
            {selected && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                Clear
              </Button>
            )}
            <Button type="button" size="xs" onClick={() => setOpen(false)}>
              Done
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
