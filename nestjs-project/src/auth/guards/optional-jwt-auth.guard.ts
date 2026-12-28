import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { BEARER_PREFIX } from '../auth.constants';
import type { JwtPayload } from '../auth.types';

/**
 * For `@Public()` routes that behave differently for a logged-in user. Without
 * a token the request goes on as anonymous. A token that is sent must be
 * valid: the 401 tells the client to refresh it, instead of silently treating
 * the user as anonymous.
 */
@Injectable()
export class OptionalJwtAuthGuard implements CanActivate {
  constructor(private readonly jwtService: JwtService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers: Record<string, string | undefined>;
      user?: JwtPayload;
    }>();
    const { authorization } = request.headers;
    if (!authorization) return true;
    if (!authorization.startsWith(BEARER_PREFIX)) {
      throw new UnauthorizedException();
    }

    try {
      request.user = await this.jwtService.verifyAsync<JwtPayload>(
        authorization.slice(BEARER_PREFIX.length),
      );
      return true;
    } catch {
      throw new UnauthorizedException();
    }
  }
}
