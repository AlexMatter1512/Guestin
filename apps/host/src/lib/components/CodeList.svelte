<script lang="ts">
  import type { Snippet } from "svelte";
  import { flip } from "svelte/animate";
  import { fly } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import { ChartNoAxesColumn, Coffee } from "@lucide/svelte";
  import * as Item from "$lib/components/ui/item";
  import { Button } from "$lib/components/ui/button";
  import { Badge } from "$lib/components/ui/badge";
  import { cn } from "$lib/utils";
  import { t } from "$lib/i18n.svelte";
  import { codesOnDay, propertyDay } from "$lib/code-dates";

  let {
    date,
    timezone,
    codes,
    doors,
    reports,
    codeRange,
    onopen,
    actions,
    empty,
    reducedMotion,
    preview,
    visible,
  }: {
    date: string;
    timezone: string;
    codes: any[];
    doors: any[];
    reports: any[];
    codeRange: (code: any) => string;
    onopen: (code: any) => void;
    actions: Snippet<[any]>;
    empty: Snippet;
    reducedMotion: boolean;
    preview: boolean;
    visible: boolean;
  } = $props();
  const roomNames = $derived(
    new Map(
      doors.filter((door) => !door.common).map((door) => [door.id, door.name]),
    ),
  );
  function roomBadges(grants: { doorId: string }[]) {
    return grants.filter((grant) => roomNames.has(grant.doorId));
  }
  const staffCodes = $derived(!date);
  const dayAt = $derived(propertyDay(timezone));
  const filtered = $derived(
    staffCodes ? codes : codes.filter(codesOnDay(date, timezone)),
  );
  const codeGroups = $derived.by(() => {
    if (staffCodes) return [{ label: "", codes: filtered }];
    const groups = [
      { label: "Arriving today", codes: [] as any[] },
      { label: "Staying", codes: [] as any[] },
      { label: "Leaving today", codes: [] as any[] },
    ];
    for (const code of filtered) {
      const starts = code.grants.map((g: any) => dayAt(g.start));
      const ends = code.grants.map((g: any) => dayAt(g.end, -1));
      const start =
        starts.sort()[0] ?? code.breakfast?.start ?? dayAt(code.created);
      const end = ends.sort().at(-1) ?? code.breakfast?.end ?? start;
      const group = start === date ? 0 : end === date ? 2 : 1;
      groups[group].codes.push(code);
    }
    return groups.filter((group) => group.codes.length);
  });
  // Resolve the filtered groups for adjacent dates before the first touch.
  $effect(() => {
    void codeGroups;
  });
</script>

<!-- Prepare each day's groups immediately, mount preview controls only during a drag. -->
<div data-day={date} inert={preview}>
  {#if visible}
    <Item.Group
      class={cn(
        "code-list",
        (staffCodes || !filtered.length) && "workspace-list",
      )}
    >
      {#if filtered.length}
        {#each codeGroups as group (group.label)}
          <section
            class="code-list-group"
            aria-label={t(group.label || "Staff access")}
          >
            {#if group.label}<h2 class="code-group-heading">
                {t(group.label)}
              </h2>{/if}
            <div class:workspace-list={!!group.label}>
              {#each group.codes as c (c.id)}{@const rooms = roomBadges(
                  c.grants,
                )}
                <article
                  animate:flip={{
                    duration: reducedMotion || preview ? 0 : 220,
                  }}
                  transition:fly={{
                    y: 8,
                    duration: reducedMotion || preview ? 0 : 180,
                    easing: cubicOut,
                  }}
                  class="code-row"
                  data-code-id={c.id}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    class="code-summary"
                    onclick={() => onopen(c)}
                    ><span class="row"
                      ><strong>{c.label}</strong>{#if c.revoked}<Badge
                          variant="secondary"
                          class="badge">{t("Revoked")}</Badge
                        >{:else if c.grants.some((g: any) => g.claim)}<Badge
                          variant="secondary"
                          class="badge attention">{t("Needs review")}</Badge
                        >{/if}</span
                    ><span class="muted validity">{codeRange(c)}</span><span
                      class="row badges"
                      >{#each rooms.slice(0, 3) as g (g.doorId)}<Badge
                          variant="secondary"
                          class="badge">{roomNames.get(g.doorId)}</Badge
                        >{/each}{#if rooms.length > 3}<Badge
                          variant="secondary"
                          class="badge">+{rooms.length - 3}</Badge
                        >{/if}{#if c.breakfast}<span class="muted"
                          ><Coffee size={13} />
                          {c.breakfastUsed}/{c.breakfast.total}</span
                        >{/if}<span
                        class="muted"
                        title={t("Successful requests")}
                        aria-label={t("Successful requests") +
                          ": " +
                          (reports.find((r) => r.id === c.id)?.accepted ?? 0)}
                        ><ChartNoAxesColumn size={13} />{reports.find(
                          (r) => r.id === c.id,
                        )?.accepted ?? 0}</span
                      ></span
                    ></Button
                  >
                  {@render actions(c)}
                </article>{/each}
            </div>
          </section>
        {/each}
      {:else}{@render empty()}{/if}
    </Item.Group>
  {/if}
</div>
