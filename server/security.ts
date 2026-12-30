import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import net from 'node:net';

const METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.internal',
  '100.100.100.200',
]);

function isPrivateOrLoopbackIp(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean === 'localhost' || clean === '::1' || clean.endsWith('.local')) {
    return true;
  }
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 10) return true;
    if (parts[0] === 127) return true;
    if (parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (net.isIPv6(clean)) {
    if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80')) return true;
  }
  return false;
}

export function validateProviderBaseUrl(
  rawUrl: string,
  options: { allowLocalNetwork: boolean }
): URL {
  const trimmed = (rawUrl || '').trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid server URL format.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (METADATA_HOSTS.has(host) || host === '0.0.0.0') {
    throw new Error('This host address is not permitted.');
  }

  if (!options.allowLocalNetwork && isPrivateOrLoopbackIp(host)) {
    throw new Error('Private or loopback addresses are only permitted for Local LLM providers.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('Embedded URL credentials are not permitted.');
  }

  return parsed;
}

/**
 * Optional private access-control middleware for remote deployments.
 * When STUDYOS_ACCESS_TOKEN is empty (default personal local mode), requests proceed directly with no login.
 */
export function optionalAccessTokenGuard(req: Request, res: Response, next: NextFunction): void {
  const configuredToken = process.env.STUDYOS_ACCESS_TOKEN?.trim();
  if (!configuredToken) {
    return next();
  }

  if (!req.path.startsWith('/api/')) {
    return next();
  }
  if (req.path === '/api/health' || req.path === '/api/access/status') {
    return next();
  }

  const headerToken = req.header('x-studyos-token') || '';
  const authHeader = req.header('authorization') || '';
  const bearerToken = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const candidate = bearerToken || headerToken;

  if (!candidate) {
    res.status(401).json({ error: 'Access token required for this remote StudyOS instance.' });
    return;
  }

  const a = Buffer.from(candidate);
  const b = Buffer.from(configuredToken);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(403).json({ error: 'Invalid access token.' });
    return;
  }

  next();
}
