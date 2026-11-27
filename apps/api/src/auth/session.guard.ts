import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService, SessionUser } from './auth.service';
import { readSessionCookie } from './cookies';

export interface AuthenticatedRequest extends Request {
  user?: SessionUser;
}

/**
 * Requires a valid, unexpired, unrevoked session cookie.
 * Owner identity always comes from the session — never from the client body.
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = readSessionCookie(request.headers.cookie);
    const user = await this.authService.validateSession(token);
    if (!user) throw new UnauthorizedException('Authentication required');
    request.user = user;
    return true;
  }
}
