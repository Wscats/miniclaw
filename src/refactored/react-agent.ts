/**
 * Mini ReAct Agent - TypeScript refactored version
 * Based on wscats-projects-refactor-spec.md
 */

export interface Tool {
  name: string;
  description: string;
  parameters: Record<string, { type: string; description: string; required?: boolean }>;
  execute(params: Record<string, unknown>): Promise<unknown>;
}

export interface AgentStep {
  thought: string;
  action?: { tool: string; params: Record<string, unknown> };
  observation?: unknown;
  finalAnswer?: string;
}

export interface AgentConfig {
  maxSteps?: number;
  verbose?: boolean;
}

export class ReActAgent {
  private tools = new Map<string, Tool>();

  constructor(
    private llm: (prompt: string) => Promise<string>,
    private config: AgentConfig = {}
  ) {}

  registerTool(tool: Tool): this {
    this.tools.set(tool.name, tool);
    return this;
  }

  async run(question: string): Promise<string> {
    const maxSteps = this.config.maxSteps || 10;
    const steps: AgentStep[] = [];

    for (let i = 0; i < maxSteps; i++) {
      const prompt = this.buildPrompt(question, steps);
      const response = await this.llm(prompt);
      const step = this.parseResponse(response);
      steps.push(step);

      if (this.config.verbose) {
        console.log(`Step ${i + 1}:`, JSON.stringify(step, null, 2));
      }

      if (step.finalAnswer) return step.finalAnswer;

      if (step.action) {
        const tool = this.tools.get(step.action.tool);
        if (!tool) {
          step.observation = `Error: Tool "${step.action.tool}" not found`;
        } else {
          try {
            step.observation = await tool.execute(step.action.params);
          } catch (error) {
            step.observation = `Error: ${(error as Error).message}`;
          }
        }
      }
    }

    return 'Max steps reached without finding an answer';
  }

  private buildPrompt(question: string, steps: AgentStep[]): string {
    const toolDescs = Array.from(this.tools.values())
      .map(t => `- ${t.name}: ${t.description}`)
      .join('\n');

    const history = steps
      .map(s => [
        `Thought: ${s.thought}`,
        s.action ? `Action: ${s.action.tool}(${JSON.stringify(s.action.params)})` : '',
        s.observation !== undefined ? `Observation: ${JSON.stringify(s.observation)}` : '',
      ].filter(Boolean).join('\n'))
      .join('\n');

    return `Tools:\n${toolDescs}\n\nQuestion: ${question}\n\n${history}\n\nRespond with Thought/Action/Final Answer.`;
  }

  parseResponse(response: string): AgentStep {
    const thoughtMatch = response.match(/Thought:\s*(.+?)(?=\n|$)/);
    const actionMatch = response.match(/Action:\s*(\w+)\((.+?)\)/);
    const finalMatch = response.match(/Final Answer:\s*(.+?)(?=\n|$)/s);

    const step: AgentStep = { thought: thoughtMatch?.[1]?.trim() || '' };

    if (finalMatch) {
      step.finalAnswer = finalMatch[1].trim();
    } else if (actionMatch) {
      try {
        step.action = { tool: actionMatch[1], params: JSON.parse(actionMatch[2]) };
      } catch {
        step.action = { tool: actionMatch[1], params: {} };
      }
    }

    return step;
  }
}
