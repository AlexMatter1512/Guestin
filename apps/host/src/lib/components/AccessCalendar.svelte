<script lang="ts">
  import {
    calendarIndex,
    codeDates,
    type CalendarCode,
    type propertyDay,
  } from "$lib/code-dates";
  import { formatDisplayDate } from "$lib/date-settings.svelte";
  import { parseDate } from "@internationalized/date";
  import * as Calendar from "$lib/components/ui/calendar";
  import CalendarDialog from "./CalendarDialog.svelte";
  import { CalendarDays } from "@lucide/svelte";
  import { hostLanguage, t } from "$lib/i18n.svelte";
  let {
    value,
    codes,
    propertyId,
    dayAt,
    onchange,
  }: {
    value: string;
    codes: CalendarCode[];
    propertyId: string;
    dayAt: ReturnType<typeof propertyDay>;
    onchange: (date: string) => void;
  } = $props();
  let hasCodes = $state<(date: string) => boolean>(() => false);
  $effect(() => {
    const source = codes,
      id = propertyId,
      day = dayAt;
    hasCodes = () => false;
    const ranges: ReturnType<typeof codeDates> = [];
    let index = 0;
    let timer: ReturnType<typeof setTimeout>;
    function build() {
      const deadline = performance.now() + 5;
      while (index < source.length && performance.now() < deadline) {
        const code = source[index++];
        if (code.propertyId === id) ranges.push(...codeDates(code, day));
      }
      if (index < source.length) timer = setTimeout(build, 0);
      else hasCodes = calendarIndex(ranges);
    }
    // Let the selected day's list paint before processing the calendar.
    const frame = requestAnimationFrame(() => {
      timer = setTimeout(build, 0);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  });
  let open = $state(false);
  const selected = $derived(parseDate(value));
  const label = $derived(formatDisplayDate(value));
</script>

<CalendarDialog
  bind:open
  title={t("Valid on date")}
  label={t("Valid on date") + ": " + label}
  variant="ghost"
  triggerClass="date-picker-trigger"
>
  {#snippet trigger()}<CalendarDays size={17} /><span>{label}</span>{/snippet}
  <Calendar.Calendar
    type="single"
    value={selected}
    locale={hostLanguage.current}
    weekStartsOn={1}
    preventDeselect
    onValueChange={(day) => {
      if (day) {
        onchange(day.toString());
        open = false;
      }
    }}
  >
    {#snippet day({ day })}
      {@const marked = hasCodes(day.toString())}
      <Calendar.Day
        class="relative"
        aria-label={day.toString() + (marked ? " · " + t("Access codes") : "")}
      >
        {#snippet children({ day: number })}
          {number}
          {#if marked}<span
              data-code-dot
              class="absolute bottom-1 size-1 rounded-full bg-current"
              aria-hidden="true"
            ></span>{/if}
        {/snippet}
      </Calendar.Day>
    {/snippet}
  </Calendar.Calendar>
  <p class="px-2 pb-1 text-xs text-muted-foreground">
    {hostLanguage.current === "it"
      ? "• Date con codici di accesso"
      : "• Dates with access codes"}
  </p>
</CalendarDialog>
