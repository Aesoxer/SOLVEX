import { LAB_GROUPS, LAB_TOOLS, labTool } from '../lab/registry.ts';
import type { LabTool } from '../lab/registry.ts';
import { useAsync } from '../lib/hooks.ts';
import { navigate } from '../lib/router.tsx';
import { Button, Empty, ErrorBox, Group, Label, Page, Row, Skeleton } from '../ui/kit.tsx';

/** A tool's code is a separate file: it is fetched when the tool is opened, and without a network that can fail, which must read as a message, not as a blank page. */
function ToolScreen({ tool }: { tool: LabTool }) {
  const loaded = useAsync(() => tool.load(), [tool]);
  const Tool = loaded.data?.default;
  return (
    <Page title={tool.title} kicker="Интерактив" back="/lab">
      {Tool ? <Tool /> : loaded.error ? <ErrorBox message="Этот раздел не загрузился. Проверьте сеть и попробуйте ещё раз." onRetry={loaded.reload} /> : <div className="stack"><Skeleton h={120} /><Skeleton h={260} /></div>}
    </Page>
  );
}

export function LabPage({ tool }: { tool?: string }) {
  if (tool) {
    const t = labTool(tool);
    if (!t) return <Page title="Нет такого раздела" back="/lab"><Empty icon="help" title="Раздел не найден" action={<Button onClick={() => navigate('/lab')}>К списку</Button>} /></Page>;
    return <ToolScreen tool={t} />;
  }
  return (
    <Page title="Интерактив" back="/">
      {LAB_GROUPS.map((g) => {
        const tools = LAB_TOOLS.filter((t) => t.group === g.id);
        if (tools.length === 0) return null;
        return (
          <section key={g.id}>
            <Label>{g.title}</Label>
            <Group>
              {tools.map((t) => <Row key={t.id} icon={t.icon} title={t.title} sub={t.sub} to={`/lab/${t.id}`} />)}
            </Group>
          </section>
        );
      })}
    </Page>
  );
}
