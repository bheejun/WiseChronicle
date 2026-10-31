package io.wisechronicle.mapping;

import io.wisechronicle.common.*;
import java.net.*;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

@Component
public class HistoryGateway {
    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build();
    private final String base, key;
    public HistoryGateway(@Value("${wc.history-url}") String base, ServiceCredential credential) {
        this.base=base; this.key=credential.value();
    }
    public Map<String,Object> get(String project, String revision, boolean raw) {
        ApiException.id(project); ApiException.id(revision);
        try {
            var request=HttpRequest.newBuilder(URI.create(base+"/internal/v1/projects/"+project+"/records/"+revision+(raw?"/evidence":"")))
                .timeout(Duration.ofSeconds(8)).header("X-Service-Key",key).GET().build();
            var response=client.send(request,HttpResponse.BodyHandlers.ofString());
            if(response.statusCode()==404) throw new ApiException(404,"이 프로젝트에서 근거 기록을 찾을 수 없습니다.");
            if(response.statusCode()==409) throw new ApiException(409,"원본 근거의 무결성 검사가 실패했습니다.");
            ApiException.require(response.statusCode()==200,503,"이력 서비스에서 근거를 확인할 수 없습니다. 잠시 후 다시 시도하세요.");
            return Json.object(response.body());
        } catch (ApiException e) { throw e; }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new ApiException(503,"근거 확인이 중단되었습니다."); }
        catch (Exception e) { throw new ApiException(503,"이력 서비스에 연결할 수 없습니다."); }
    }
    public Map<String,Object> query(String project,String operation,Object body) {
        ApiException.id(project);
        try {
            var request=HttpRequest.newBuilder(URI.create(base+"/internal/v1/projects/"+project+"/entity-records/"+operation))
                .timeout(Duration.ofSeconds(15)).header("X-Service-Key",key).header("Content-Type","application/json")
                .POST(HttpRequest.BodyPublishers.ofString(Json.write(body))).build();
            var response=client.send(request,HttpResponse.BodyHandlers.ofString());
            if(Set.of(400,404,409,410).contains(response.statusCode())) throw new ApiException(response.statusCode(),Json.text(Json.object(response.body()),"message","대상 이력 조회에 실패했습니다."));
            ApiException.require(response.statusCode()==200,503,"이력 서비스에 연결할 수 없습니다.");
            return Json.object(response.body());
        } catch(ApiException e) { throw e; }
        catch(InterruptedException e) { Thread.currentThread().interrupt(); throw new ApiException(503,"조회가 중단되었습니다."); }
        catch(Exception e) { throw new ApiException(503,"이력 서비스에 연결할 수 없습니다."); }
    }
}
