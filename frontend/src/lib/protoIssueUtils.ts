import type { ProtoDependencyCheck, ProtoDependencyIssue } from './types';

export type ProtoIssueSummary = {
  title: string;
  lines: string[];
  actionHint?: string;
};

export type ProtoIssueSummaryInput = {
  check?: ProtoDependencyCheck;
  issue?: ProtoDependencyIssue;
  interactive?: boolean;
};

/** Basename of a proto path (handles / and \). */
export function shortProtoPath(path: string): string {
  const parts = path.split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** Whether a dependency issue belongs to a registered proto file row. */
export function matchProtoIssueToFile(issue: ProtoDependencyIssue | undefined, fileName: string): boolean {
  if (!issue || !fileName) return false;
  const f = issue.File || '';
  if (!f) return false;
  const fb = shortProtoPath(f);
  return fb === fileName || f.endsWith('/' + fileName);
}

export function getProtoIssueSummary(input: ProtoIssueSummaryInput): ProtoIssueSummary {
  const { check, issue, interactive } = input;

  if (issue) {
    const lines: string[] = [];
    if (issue.Missing) {
      lines.push(`Missing: ${shortProtoPath(issue.Missing)}`);
    } else if (issue.Message) {
      lines.push(issue.Message);
    } else {
      lines.push('Dependency issue');
    }
    if (issue.ConflictWith) {
      lines.push(`Conflicts with ${shortProtoPath(issue.ConflictWith)}`);
    }
    return {
      title: 'Dependency issue',
      lines,
    };
  }

  if (check) {
    if (check.missing && check.missing.length > 0) {
      const shown = check.missing.slice(0, 3).map(shortProtoPath);
      const lines = [...shown];
      if (check.missing.length > 3) {
        lines.push(`+${check.missing.length - 3} more`);
      }
      return {
        title: 'Missing imports',
        lines,
        actionHint: interactive ? 'Fix in Manage protos' : undefined,
      };
    }

    const firstIssue = check.issues?.[0];
    if (firstIssue?.Missing) {
      return {
        title: 'Missing import',
        lines: [shortProtoPath(firstIssue.Missing)],
        actionHint: interactive ? 'Fix in Manage protos' : undefined,
      };
    }
    if (firstIssue?.Message) {
      return {
        title: 'Dependency issue',
        lines: [firstIssue.Message],
        actionHint: interactive ? 'Fix in Manage protos' : undefined,
      };
    }

    return {
      title: 'Dependency issue',
      lines: ['Protos failed to compile'],
      actionHint: interactive ? 'Fix in Manage protos' : undefined,
    };
  }

  return {
    title: 'Dependency issue',
    lines: ['Unknown dependency issue'],
  };
}

/** One-line accessible label (no click affordance). */
export function getProtoIssueAriaLabel(summary: ProtoIssueSummary): string {
  const detail = summary.lines.join(', ');
  return detail ? `${summary.title}: ${detail}` : summary.title;
}

export function hasProtoCompileIssue(check: ProtoDependencyCheck | undefined): check is ProtoDependencyCheck {
  return !!check && check.ok === false;
}
