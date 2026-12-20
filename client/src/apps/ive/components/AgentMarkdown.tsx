import React from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Markdown for agent replies: bold, lists, inline code, links, tables (GFM).
 * Styled per element with Tailwind (the IVe Tailwind CDN has no typography
 * plugin). Raw HTML in the model's text is not rendered — react-markdown's
 * default, kept on purpose.
 */
const components: Components = {
  p: ({ children }) => <p className="leading-relaxed [&:not(:first-child)]:mt-2">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-slate-900 dark:text-white">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  ul: ({ children }) => <ul className="list-disc pl-5 mt-2 space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal pl-5 mt-2 space-y-1">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed pl-0.5 [&>p]:mt-0">{children}</li>,
  h1: ({ children }) => <h3 className="font-bold text-slate-900 dark:text-white mt-3">{children}</h3>,
  h2: ({ children }) => <h3 className="font-bold text-slate-900 dark:text-white mt-3">{children}</h3>,
  h3: ({ children }) => <h4 className="font-semibold text-slate-900 dark:text-white mt-3">{children}</h4>,
  code: ({ children }) => (
    <code className="font-mono text-[0.85em] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-900 text-slate-800 dark:text-slate-200">
      {children}
    </code>
  ),
  pre: ({ children }) => (
    <pre className="mt-2 p-3 rounded-lg bg-slate-100 dark:bg-slate-900 overflow-x-auto text-xs [&>code]:bg-transparent [&>code]:p-0">
      {children}
    </pre>
  ),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
      {children}
    </a>
  ),
  table: ({ children }) => (
    <div className="mt-2 overflow-x-auto">
      <table className="text-xs border-collapse">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border border-slate-200 dark:border-slate-700 px-2 py-1 text-left font-semibold">{children}</th>,
  td: ({ children }) => <td className="border border-slate-200 dark:border-slate-700 px-2 py-1">{children}</td>,
};

const AgentMarkdown: React.FC<{ children: string }> = ({ children }) => (
  <div className="text-sm">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
      {children}
    </ReactMarkdown>
  </div>
);

export default AgentMarkdown;
