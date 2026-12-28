import { type ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { JwtPayload } from '../auth.types';
import { OptionalJwtAuthGuard } from './optional-jwt-auth.guard';

const PAYLOAD: JwtPayload = { sub: 'user-1', email: 'user@example.com' };

describe('OptionalJwtAuthGuard', () => {
  const jwtService = new JwtService({ secret: 'test-secret' });
  const guard = new OptionalJwtAuthGuard(jwtService);

  const buildRequest = (
    authorization?: string,
  ): { headers: { authorization?: string }; user?: JwtPayload } => ({
    headers: { authorization },
  });
  const activate = (request: object): Promise<boolean> =>
    guard.canActivate({
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext);

  it('should let an anonymous request through without a user', async () => {
    const request = buildRequest();

    await expect(activate(request)).resolves.toBe(true);
    expect(request.user).toBeUndefined();
  });

  it('should identify the user of a valid token', async () => {
    const request = buildRequest(`Bearer ${jwtService.sign(PAYLOAD)}`);

    await expect(activate(request)).resolves.toBe(true);
    expect(request.user).toMatchObject(PAYLOAD);
  });

  it.each([
    ['a malformed token', 'Bearer not-a-token'],
    ['another scheme', 'Basic dXNlcjpwYXNz'],
    [
      'an expired token',
      `Bearer ${jwtService.sign(PAYLOAD, { expiresIn: -1 })}`,
    ],
    [
      'a token signed with another secret',
      `Bearer ${jwtService.sign(PAYLOAD, { secret: 'other' })}`,
    ],
  ])('should reject %s', async (_case, authorization) => {
    await expect(activate(buildRequest(authorization))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
