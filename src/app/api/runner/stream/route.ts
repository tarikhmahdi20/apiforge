import { prisma } from '@/lib/prisma';
import { dispatchHttpRequest, loadEnvironmentVariablesMap } from '@/lib/http-dispatcher';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: string, payload: any) => {
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`)
          );
        } catch {
          // Stream closed by client
        }
      };

      try {
        const body = await req.json();
        const {
          collectionId,
          folderId,
          suiteId,
          runName,
          requestIds = [],
          environmentId,
          iterations = 1,
          datasetRows = [],
          delayMs = 0,
          stopOnFailure = false,
          initialVariables = {},
          workspaceId = 'default-workspace-id',
          globalHeaders = [],
          overrideEndpointHeaders = true,
          forceToken = '',
          overrideUrlTokens = true,
          overrideAuthHeaders = true,
          allowSelfSignedSsl = true,
          timeoutMs = 30000,
        } = body;

        let requestsToRun: any[] = [];
        if (Array.isArray(requestIds) && requestIds.length > 0) {
          const fetched = await prisma.apiRequest.findMany({
            where: { id: { in: requestIds } },
            include: { folder: true, collection: true },
          });
          const byId = new Map(fetched.map((r) => [r.id, r]));
          requestsToRun = requestIds.map((id: string) => byId.get(id)).filter(Boolean);
        } else if (folderId) {
          requestsToRun = await prisma.apiRequest.findMany({
            where: { folderId },
            include: { folder: true, collection: true },
            orderBy: { order: 'asc' },
          });
        } else if (collectionId) {
          requestsToRun = await prisma.apiRequest.findMany({
            where: { collectionId },
            include: { folder: true, collection: true },
            orderBy: { order: 'asc' },
          });
        }

        if (requestsToRun.length === 0) {
          sendEvent('error', { error: 'No requests found to execute' });
          controller.close();
          return;
        }

        const envVars = await loadEnvironmentVariablesMap(environmentId);
        let runtimeVariables: Record<string, string> = {
          ...envVars,
          ...(initialVariables || {}),
        };

        let masterToken = String(forceToken || '').trim();
        if (!masterToken && initialVariables?.['token']) {
          masterToken = String(initialVariables['token']).trim();
        }
        if (masterToken) {
          runtimeVariables['token'] = masterToken;
          runtimeVariables['access_token'] = masterToken;
          runtimeVariables['authToken'] = masterToken;
        }

        const hasDataset = Array.isArray(datasetRows) && datasetRows.length > 0;
        const effectiveIterations = hasDataset ? datasetRows.length : Math.max(1, Number(iterations) || 1);
        const totalPlannedSteps = effectiveIterations * requestsToRun.length;

        sendEvent('init', {
          totalPlannedSteps,
          iterations: effectiveIterations,
          requestsPerIteration: requestsToRun.length,
        });

        const variableVaultHistory: Array<{
          stepName: string;
          captured: Record<string, { value: string; source: string }>;
        }> = [];
        const results: any[] = [];
        let passedCount = 0;
        let failedCount = 0;
        let currentStepNumber = 0;
        let halted = false;
        const runStartTime = Date.now();

        for (let iterIdx = 0; iterIdx < effectiveIterations; iterIdx++) {
          if (halted || req.signal.aborted) break;

          const rowVars: Record<string, string> = {};
          if (hasDataset && datasetRows[iterIdx] && typeof datasetRows[iterIdx] === 'object') {
            Object.entries(datasetRows[iterIdx]).forEach(([k, v]) => {
              rowVars[k] = String(v ?? '');
            });
          }

          const iterRuntimeVars: Record<string, string> = {
            ...runtimeVariables,
            ...rowVars,
          };

          for (let reqIndex = 0; reqIndex < requestsToRun.length; reqIndex++) {
            if (req.signal.aborted) {
              halted = true;
              break;
            }

            const reqObj = requestsToRun[reqIndex];
            currentStepNumber++;

            const stepLabel =
              effectiveIterations > 1 ? `[Iter ${iterIdx + 1}] ${reqObj.name}` : reqObj.name;

            sendEvent('step_start', {
              stepNumber: currentStepNumber,
              totalPlannedSteps,
              iteration: iterIdx + 1,
              requestName: stepLabel,
              method: reqObj.method,
              url: reqObj.url,
            });

            if (delayMs > 0 && currentStepNumber > 1) {
              await new Promise((resolve) => setTimeout(resolve, delayMs));
            }

            const globalHeadersOverride: Record<string, string> = {};
            if (Array.isArray(globalHeaders)) {
              globalHeaders.forEach((gh: any) => {
                if (gh && gh.enabled !== false && gh.key && String(gh.key).trim()) {
                  const k = String(gh.key).trim();
                  if (k.toLowerCase() === 'host') {
                    if (reqObj.url.includes('127.0.0.1') || reqObj.url.includes('localhost')) {
                      globalHeadersOverride[k] = String(gh.value ?? '');
                    }
                  } else if (overrideEndpointHeaders) {
                    globalHeadersOverride[k] = String(gh.value ?? '');
                  }
                }
              });
            }

            let effectiveUrl = reqObj.url;
            if (masterToken && overrideUrlTokens) {
              effectiveUrl = effectiveUrl.replace(
                /([?&](?:token|access_token|authToken|auth_token|jwt)=)[^&]*/gi,
                `$1${encodeURIComponent(masterToken)}`
              );
            }

            let effectiveAuth = reqObj.auth as any;
            if (masterToken && overrideAuthHeaders) {
              effectiveAuth = { type: 'bearer', token: masterToken };
            }

            const dispatched = await dispatchHttpRequest({
              name: reqObj.name,
              method: reqObj.method,
              url: effectiveUrl,
              headers: reqObj.headers as any,
              queryParams: reqObj.queryParams as any,
              bodyType: reqObj.bodyType,
              body: reqObj.body,
              auth: effectiveAuth,
              preScript: reqObj.preScript,
              postScript: reqObj.postScript,
              assertions: reqObj.assertions as any,
              variables: iterRuntimeVars,
              globalHeadersOverride,
              allowSelfSignedSsl,
              timeoutMs,
            });

            runtimeVariables = { ...runtimeVariables, ...dispatched.updatedVariables };
            if (masterToken) {
              runtimeVariables['token'] = masterToken;
              runtimeVariables['access_token'] = masterToken;
            }
            Object.assign(iterRuntimeVars, runtimeVariables, rowVars);

            if (Object.keys(dispatched.capturedVariables).length > 0) {
              variableVaultHistory.push({
                stepName: stepLabel,
                captured: dispatched.capturedVariables,
              });
            }

            if (dispatched.passed) passedCount++;
            else failedCount++;

            const stepResult = {
              apiRequestId: reqObj.id,
              requestName: stepLabel,
              folderName: reqObj.folder?.name || 'Ungrouped',
              url: dispatched.finalUrl,
              method: dispatched.method,
              statusCode: dispatched.statusCode,
              responseTime: dispatched.responseTime,
              responseSize: dispatched.responseSize,
              status: dispatched.passed ? 'PASSED' : 'FAILED',
              requestData: {
                url: dispatched.finalUrl,
                method: dispatched.method,
                headers: dispatched.resolvedHeaders,
                body: dispatched.resolvedBody || null,
                curl: dispatched.generatedCurl,
                folder: reqObj.folder?.name || 'Ungrouped',
                iteration: iterIdx + 1,
              },
              responseData: {
                statusCode: dispatched.statusCode,
                headers: dispatched.responseHeaders,
                body: dispatched.responseBody,
                responseTime: dispatched.responseTime,
                capturedVariables: dispatched.capturedVariables,
                logs: dispatched.logs,
              },
              assertions: dispatched.assertions,
              error: dispatched.error,
              capturedVariables: dispatched.capturedVariables,
            };

            results.push(stepResult);

            sendEvent('step_result', {
              stepNumber: currentStepNumber,
              totalPlannedSteps,
              passedCount,
              failedCount,
              result: stepResult,
              vault: runtimeVariables,
            });

            if (stopOnFailure && !dispatched.passed) {
              halted = true;
              break;
            }
          }
        }

        const totalDuration = Date.now() - runStartTime;
        const totalTests = results.length;
        const passRate = totalTests > 0 ? (passedCount / totalTests) * 100 : 0;
        const collectionTitle = requestsToRun[0]?.collection?.name || requestsToRun[0]?.name || 'Collection';

        const testRun = await prisma.testRun.create({
          data: {
            workspaceId,
            suiteId: suiteId || null,
            name:
              runName ||
              `${suiteId ? 'Suite Run' : 'Collection Run'}: ${collectionTitle} (${results.length} steps)`,
            type: suiteId ? 'SUITE' : 'COLLECTION',
            status: failedCount === 0 ? 'COMPLETED' : 'FAILED',
            totalTests,
            passedTests: passedCount,
            failedTests: failedCount,
            passRate: parseFloat(passRate.toFixed(1)),
            durationMs: totalDuration,
            summary: {
              iterations: effectiveIterations,
              dataDriven: hasDataset,
              passedCount,
              failedCount,
              totalDuration,
              aborted: req.signal.aborted,
              activeVariables: runtimeVariables,
              vaultHistory: variableVaultHistory,
            },
            results: {
              create: results.map((r) => ({
                apiRequestId: r.apiRequestId,
                requestName: r.requestName,
                url: r.url,
                method: r.method,
                statusCode: r.statusCode,
                responseTime: r.responseTime,
                responseSize: r.responseSize,
                status: r.status,
                requestData: r.requestData,
                responseData: r.responseData,
                assertions: r.assertions,
                error: r.error,
              })),
            },
          },
          include: { results: true },
        });

        await prisma.auditLog.create({
          data: {
            workspaceId,
            action: 'STREAM_COLLECTION_RUN',
            target: testRun.name,
            details: { testRunId: testRun.id, totalTests, passedCount, failedCount },
          },
        });

        sendEvent('done', {
          success: true,
          testRun,
          vault: runtimeVariables,
          vaultHistory: variableVaultHistory,
        });
        controller.close();
      } catch (err: any) {
        sendEvent('error', { error: err?.message || 'Streaming execution failed' });
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    },
  });
}

